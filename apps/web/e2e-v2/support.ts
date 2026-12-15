import { expect, type Page } from "@playwright/test";
import { Client } from "pg";
import { testIin } from "@/seed/kz-id";
import { ru } from "@/i18n/ru";
import { DEFAULT_FURNITURE_TYPES, SEGMENT_NAMES } from "@/verticals/furniture";
import { assertSafeDatabase } from "./safe-database";

/**
 * Общее для сценариев и скрипта снимков интерфейса: новые номера и ИИН, открытие страницы после гидратации,
 * чтение кода входа с экрана. Модуль не использует expect: его импортирует и scripts/shots.ts (вне Playwright Test).
 * Подписи — только из ru.
 */

const login = ru.app.login;

export type PhoneNumber = {
  /** Как вводит человек: «+7 7XX XXX XX XX». */
  typed: string;
  /** Десять цифр национальной части: «7XXXXXXXXX». */
  digits: string;
};

/**
 * Новый казахстанский мобильный номер. identity стенда отвечает «слишком часто» на повтор кода раньше минуты и ограничивает
 * новые номера суточным потолком на префикс (первые 6 цифр) — случайные цифры разносят номера по префиксам.
 */
export function freshPhone(): PhoneNumber {
  const rest = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10)).join("");
  const digits = `7${rest}`;
  return {
    typed: `+7 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8)}`,
    digits,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Новый тестовый ИИН с верной контрольной цифрой: дата рождения и порядковая часть случайные (не все основы допустимы — повтор). */
export function freshIin(): string {
  for (;;) {
    const birth = `${pad(70 + Math.floor(Math.random() * 30))}${pad(1 + Math.floor(Math.random() * 12))}${pad(1 + Math.floor(Math.random() * 28))}`;
    try {
      return testIin(birth, 3, 1 + Math.floor(Math.random() * 9999));
    } catch {
      // Для этой основы нет допустимой контрольной цифры.
    }
  }
}

/** Открыть адрес и дождаться загрузки скриптов: нажатие до гидратации отправило бы форму браузером, а не действием. */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

/**
 * Код из плашки на экране шага кода: входа (плашка — одна строка «Ваш код: NNNNNN») или почты (`shownCode` —
 * ru.app.onboarding.email.code.shownCode).
 */
export async function readShownCode(page: Page, shownCode: (code: string) => string = login.code.shownCode): Promise<string> {
  const shown = page.getByText(new RegExp(shownCode("\\d{6}")));
  await shown.waitFor({ state: "visible" });
  const code = (await shown.textContent())?.match(/\d{6}/)?.[0];
  if (!code) throw new Error("Код не найден на экране");
  return code;
}

export type LoginRole = "client" | "executor";

/**
 * Номер к виду `User.phone` (`+7XXXXXXXXXX`): спеки передают его по-разному — «+7 777 123 45 67», «7771234567»,
 * «+77000000101». Не казахстанский мобильный — ошибка.
 */
export function userPhone(phone: string): string {
  const national = nationalPart(phone);
  if (!/^7\d{9}$/.test(national)) throw new Error(`Номер «${phone}» не похож на казахстанский мобильный`);
  return `+7${national}`;
}

/** Национальная часть: с «+» — после кода страны 7; без него — 10 цифр как есть, у 11 цифр с первой 7 или 8 — без неё. */
function nationalPart(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (phone.trim().startsWith("+")) return digits.startsWith("7") ? digits.slice(1) : "";
  return digits.length === 11 && /^[78]/.test(digits) ? digits.slice(1) : digits;
}

/**
 * «Не показывать подсказки» человеку с этим номером в базе e2e (спека 2026-12-15, R10): сценарии идут без знакомства и
 * подсказок. `true` — строка `User` есть (отметка стоит), `false` — номера в базе ещё нет, `null` — базы e2e нет
 * (`vps-smoke` на стенде: там отметки ставит сид). Повтор безопасен.
 */
async function markGuidesOff(phone: string): Promise<boolean | null> {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) return null;
  assertSafeDatabase(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const user = await db.query<{ id: string }>(`select id from "User" where phone = $1`, [userPhone(phone)]);
    const userId = user.rows[0]?.id;
    if (!userId) return false;
    await db.query(`insert into "GuideMark" ("userId", key, "createdAt") values ($1, 'guides:off', now()) on conflict do nothing`, [userId]);
    return true;
  } finally {
    await db.end();
  }
}

/** «Не показывать подсказки» человеку с этим номером в базе e2e; без `E2E_DATABASE_URL` или без строки `User` — ничего. */
export async function guidesOff(phone: string): Promise<void> {
  await markGuidesOff(phone);
}

const ONBOARDING_STEPS = ["/consent", "/welcome"] as const;
const WIZARD_STEP_MS = 30_000;

const primary = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/**
 * Вход по номеру через `/login`: роль → номер → код с экрана → «Войти». Роль выбирается только на первом шаге
 * (по умолчанию «Я покупатель»; у уже заведённого человека выбор ничего не меняет). Возвращается, когда адрес ушёл с экрана
 * входа: новый номер — на первый шаг онбординга, известный — туда, где он остановился. `phone` — в любом виде, который
 * принимает поле («+7 777 123 45 67» или «7771234567»).
 * `guides` (по умолчанию `"off"`) — подсказки и знакомство выключены (R10): известному номеру — до входа, новому — сразу
 * после входа (строка `User` появляется при входе), до шагов анкеты. `"on"` — только для e2e самих подсказок.
 */
export async function loginV2(page: Page, phone: string, options: { role?: LoginRole; next?: string; guides?: "off" | "on" } = {}): Promise<void> {
  const t = login;
  const guidesOffLater = options.guides !== "on" && (await markGuidesOff(phone)) === false;
  await open(page, options.next ? `/login?${new URLSearchParams({ next: options.next })}` : "/login");
  if (options.role === "executor") await page.getByText(t.role.executor, { exact: true }).click();
  // Нажатие до гидратации теряется (шаг роли — клиентский): повторяем, пока не откроется шаг телефона.
  await expect(async () => {
    await primary(page, t.role.submit).click();
    await page.getByLabel(t.phone.label).waitFor({ state: "visible", timeout: 3_000 });
  }).toPass({ timeout: WIZARD_STEP_MS });
  await page.getByLabel(t.phone.label).fill(phone);
  await primary(page, t.phone.submit).click();
  const code = await readShownCode(page);
  await page.getByLabel(t.code.label).fill(code);
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: WIZARD_STEP_MS });
  await page.waitForLoadState("networkidle");
  if (guidesOffLater && (await markGuidesOff(phone)) !== true) throw new Error(`После входа нет строки User для номера «${phone}» в базе e2e`);
}

/** Новый адрес почты (строчными — так его показывает экран после нормализации). */
export const freshEmail = (): string => `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

/**
 * Пройти шаги онбординга, которые есть на пути: согласие → имя («Как к вам обращаться?»). Почта — не шаг входа (её
 * подтверждает `confirmEmail`). Начинать можно с любого шага (после `loginV2`); шаг, которого нет в адресе, пропускается.
 * Заканчивается, когда адрес вышел за пределы шагов: новый человек — у себя дома (или на `next`).
 */
export async function passOnboarding(page: Page, options: { name?: string } = {}): Promise<void> {
  const consent = ru.app.onboarding.consent;
  const welcome = ru.app.onboarding.welcome;
  const pathOf = () => new URL(page.url()).pathname.replace(/\/+$/, "");

  for (let guard = 0; guard < ONBOARDING_STEPS.length + 1; guard += 1) {
    const here = pathOf();
    if (here === "/consent") {
      await page.getByText(consent.agree, { exact: true }).click();
      await primary(page, consent.submit).click();
      await page.waitForURL((url) => !url.pathname.startsWith("/consent"), { timeout: WIZARD_STEP_MS });
    } else if (here === "/welcome") {
      await page.getByLabel(welcome.name).fill(options.name ?? "Ерлан");
      await primary(page, welcome.submit).click();
      await page.waitForURL((url) => !url.pathname.startsWith("/welcome"), { timeout: WIZARD_STEP_MS });
    } else {
      return;
    }
    await page.waitForLoadState("networkidle");
  }
}

/**
 * Подтвердить почту на открытом экране `/email` (адрес → код из плашки на экране: у identity стенда заглушка писем).
 * Заканчивается, когда адрес ушёл с экрана почты: на `next` или в «Контакты» профиля.
 */
export async function confirmEmail(page: Page, address: string = freshEmail()): Promise<void> {
  const email = ru.app.onboarding.email;
  await page.getByLabel(email.address.label).fill(address);
  await primary(page, email.address.submit).click();
  await page.getByLabel(email.code.label).fill(await readShownCode(page, email.code.shownCode));
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
  await page.waitForURL((url) => !url.pathname.startsWith("/email"), { timeout: WIZARD_STEP_MS });
  await page.waitForLoadState("networkidle");
}

/**
 * Вошедший покупатель публикует заказ-тендер «Комфорта» на кухню в Астане (мастер заказа без фото и описания); возвращает
 * id заказа (адрес карточки после отправки).
 */
export async function publishTender(page: Page): Promise<string> {
  const w = ru.app.requests.wizard;
  await open(page, "/requests/new");
  await page.getByText(DEFAULT_FURNITURE_TYPES[0].name, { exact: true }).click();
  await primary(page, w.next).click();
  await page.waitForURL(/step=segment/);
  await page.getByText(SEGMENT_NAMES.COMFORT, { exact: true }).click();
  await primary(page, w.next).click();
  await page.waitForURL(/step=room/);
  await primary(page, w.next).click();
  await page.waitForURL(/step=place/);
  await page.getByLabel(w.place.city, { exact: true }).fill("Астана");
  await primary(page, w.next).click();
  await page.waitForURL(/step=send/);
  await primary(page, w.submit).click();
  await page.waitForURL(/\/requests\/[^/?]+\?sent=1/);
  const id = new URL(page.url()).pathname.split("/").at(-1);
  if (!id) throw new Error("Нет id заказа в адресе карточки");
  return id;
}
