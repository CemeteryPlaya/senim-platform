import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { ru } from "@/i18n/ru";
import { CONSENT_DOCUMENTS } from "@/i18n/ru/consent";
import { assertSafeDatabase } from "./safe-database";
import { freshPhone, guidesOff, loginV2, open, passOnboarding, readShownCode } from "./support";

/**
 * Первые шаги после входа в новом интерфейсе: согласие на обработку данных → имя («Как к вам обращаться?»). Почта — не шаг
 * входа (email.spec.ts), ФИО и ИИН покупатель вводит при заключении оферты (flows/negotiation.spec.ts). Вход новым номером
 * через код с экрана (номера каждый раз новые: identity стенда помнит их между прогонами). Вошедший с непройденными шагами
 * не застревает на главной и гостевых страницах; прошедший видит обычную оболочку. Подписи — только из ru; на каждом
 * экране ровно один h1 и не больше одного главного действия.
 */

const login = ru.app.login;
const consent = ru.app.onboarding.consent;
const welcome = ru.app.onboarding.welcome;
const shell = ru.app.shell;
const doc = CONSENT_DOCUMENTS.PD_PROCESSING;

/** Ровно один `<h1>` и не больше одного главного действия на экране. */
async function expectScreenRules(page: Page) {
  await expect(page.locator("h1")).toHaveCount(1);
  expect(
    await page.locator("[data-primary-action]").count(),
  ).toBeLessThanOrEqual(1);
}

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });
const primary = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/**
 * Вход новым номером с шага номера: код с экрана → «Войти». Заканчивается на экране согласия. Сразу после входа —
 * «Не показывать подсказки» (R10, как в `loginV2`): знакомство на первой главной закрыло бы её окном.
 */
async function signInNewcomer(page: Page, path = "/login?step=phone") {
  const phone = freshPhone().typed;
  await open(page, path);
  await page.getByLabel(login.phone.label).fill(phone);
  await primary(page, login.phone.submit).click();
  const code = await readShownCode(page);
  await page.getByLabel(login.code.label).fill(code);
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
  await page.waitForURL(/\/consent/);
  await page.waitForLoadState("networkidle");
  await guidesOff(phone);
}

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
});

test("новый номер: согласие → имя → главная; ошибки у полей, введённое не теряется; шаги больше не открываются", async ({
  page,
}) => {
  await signInNewcomer(page);

  // Согласие: шаг 1 из 2, текст целиком в области прокрутки, одна главная кнопка.
  await expect(heading(page, consent.title)).toBeVisible();
  await expect(page.getByText(ru.app.onboarding.step(1, 2))).toBeVisible();
  await expectScreenRules(page);
  const text = page.getByRole("region", { name: consent.textLabel });
  await expect(text).toContainText(doc.sections[0].heading);
  await expect(text).toHaveAttribute("tabindex", "0");
  // Плашки «Черновик, требует юридической проверки» нет: текст согласия — рабочая редакция.
  await expect(page.getByText(/юридической проверки/)).toHaveCount(0);

  // Без отметки — ошибка у поля, дальше не уходим.
  await primary(page, consent.submit).click();
  await expect(page.getByText(consent.errors.required)).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: consent.agree }),
  ).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/consent$/);

  // С отметкой — имя: «Шаг 2 из 2», одно поле, без пояснений.
  await page.getByText(consent.agree, { exact: true }).click();
  await primary(page, consent.submit).click();
  await expect(heading(page, welcome.title)).toBeVisible();
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByText(ru.app.onboarding.step(2, 2))).toBeVisible();
  await expectScreenRules(page);
  await expect(page.getByRole("main").getByRole("textbox")).toHaveCount(1);
  const name = page.getByLabel(welcome.name);

  // Пусто — ошибка у поля.
  await primary(page, welcome.submit).click();
  await expect(page.getByText(welcome.nameRequired, { exact: true })).toBeVisible();
  await expect(name).toHaveAttribute("aria-invalid", "true");

  // Без букв — ошибка у поля, введённое остаётся.
  await name.fill("12345");
  await primary(page, welcome.submit).click();
  await expect(page.getByText(welcome.nameInvalid, { exact: true })).toBeVisible();
  await expect(name).toHaveValue("12345");
  await expect(name).toHaveAttribute("aria-invalid", "true");

  // Верное имя — главная с обращением по имени; почту не спрашивали. Вернуться на шаги нельзя: они пройдены.
  await name.fill("Ерлан");
  await primary(page, welcome.submit).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(heading(page, ru.app.buyer.home.title("Ерлан"))).toBeVisible();
  await open(page, "/welcome");
  await expect(page).toHaveURL(/\/$/);
  await open(page, "/consent");
  await expect(page).toHaveURL(/\/$/);
});

test("next проходит через все шаги; после согласия страница имени ведёт дальше, а не по кругу", async ({
  page,
}) => {
  const next = "/about";
  await signInNewcomer(
    page,
    `/login?${new URLSearchParams({ step: "phone", next })}`,
  );
  await expect(page).toHaveURL(
    new RegExp(`/consent\\?next=${encodeURIComponent(next)}$`),
  );

  await page.getByText(consent.agree, { exact: true }).click();
  await primary(page, consent.submit).click();
  await expect(page).toHaveURL(
    new RegExp(`/welcome\\?next=${encodeURIComponent(next)}$`),
  );

  // Имя до согласия не открыть — а после согласия оно открыто, согласие же ведёт на него.
  await open(page, `/consent?next=${encodeURIComponent(next)}`);
  await expect(page).toHaveURL(
    new RegExp(`/welcome\\?next=${encodeURIComponent(next)}$`),
  );
});

test("гость на шагах — на вход; на шагах сосредоточенная оболочка, «Выйти» в шапке ведёт на вход", async ({ page }) => {
  await open(page, "/consent");
  await expect(page).toHaveURL(/\/login$/);
  await open(page, "/welcome");
  await expect(page).toHaveURL(/\/login$/);

  await signInNewcomer(page);
  // Нет ни вкладок, ни разделов, ни «Назад»; «Выйти» одна, в шапке; в доке только «Даю согласие».
  await expect(page.getByRole("navigation", { name: shell.navLabel })).toHaveCount(0);
  await expect(page.getByRole("link", { name: new RegExp(`^${ru.app.kit.back}`) })).toHaveCount(0);
  await expect(page.getByRole("button", { name: shell.logout, exact: true })).toHaveCount(1);
  await expect(page.locator("[data-action-dock]").getByRole("button")).toHaveCount(1);
  // Название на шагах — текст, а не ссылка: уходить со шагов некуда, кроме «Выйти».
  await expect(page.getByRole("link", { name: ru.common.brand })).toHaveCount(0);
  await expect(page.getByRole("banner").getByText(ru.common.brand, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: shell.logout, exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("телефон: на первом экране согласия видны заголовок, начало текста, отметка и кнопка; док не перекрывает отметку", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "первый экран — только телефон");
  await signInNewcomer(page);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("нет размера окна");
  const checkbox = page.getByText(consent.agree, { exact: true });
  const dock = page.locator("[data-action-dock]");
  await expect(heading(page, consent.title)).toBeInViewport();
  await expect(page.getByRole("region", { name: consent.textLabel })).toBeInViewport();
  await expect(checkbox).toBeInViewport({ ratio: 1 });
  await expect(primary(page, consent.submit)).toBeInViewport({ ratio: 1 });
  const [box, dockBox] = [await checkbox.boundingBox(), await dock.boundingBox()];
  expect(box && dockBox && box.y + box.height <= dockBox.y).toBe(true);
  // Панели вкладок нет, док у самого нижнего края.
  await expect(page.locator("[data-tab-bar]")).toHaveCount(0);
  expect(dockBox && viewport.height - (dockBox.y + dockBox.height)).toBeLessThanOrEqual(24);
});

test("телефон 390×844: отметка и «Даю согласие» видны без прокрутки страницы; в конце текста подпись «Прокрутите…» гаснет", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "mobile", "первый экран — только телефон");
  await page.setViewportSize({ width: 390, height: 844 });
  await signInNewcomer(page);
  await expect(page.getByText(consent.agree, { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(primary(page, consent.submit)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const fade = page.locator("[data-end]");
  await expect(fade).toHaveAttribute("data-end", "false");
  await expect(page.getByText(consent.scrollHint)).toHaveAttribute("aria-hidden", "false");
  await page.getByRole("region", { name: consent.textLabel }).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(fade).toHaveAttribute("data-end", "true");
  await expect(page.getByText(consent.scrollHint)).toHaveAttribute("aria-hidden", "true");
});

/**
 * Как на стенде после пересева базы web: identity помнит человека (согласие, имя), а в проекции web имени нет. Стирается
 * только строка этого нового человека в базе e2e (`senim_v2web_*`).
 */
async function forgetNameInWeb(phoneDigits: string): Promise<void> {
  const url = process.env.E2E_DATABASE_URL ?? "";
  assertSafeDatabase(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const res = await db.query(`update "User" set "displayName" = null where phone = $1`, [`+7${phoneDigits}`]);
    if (res.rowCount !== 1) throw new Error(`Нет пользователя +7${phoneDigits} в базе e2e`);
  } finally {
    await db.end();
  }
}

test("имя — последний шаг: «Я мастер» — анкета сразу в обычной оболочке, без перезагрузки; после пересева web имя не спрашивается снова", async ({
  page,
  context,
}, info) => {
  const phone = freshPhone();
  await loginV2(page, phone.typed, { role: "executor" });
  await expect(heading(page, consent.title)).toBeVisible();
  await page.getByText(consent.agree, { exact: true }).click();
  await primary(page, consent.submit).click();
  await expect(heading(page, welcome.title)).toBeVisible();
  await page.getByLabel(welcome.name).fill("Ерлан");
  await primary(page, welcome.submit).click();

  // Почта не шаг входа — сразу дом идущего к профилю мастера, анкета (выбор «Я мастер» живёт до её отправки). Оболочка уже
  // обычная: сосредоточенная шапка (название и «Выйти») без меню до перезагрузки не остаётся.
  await page.waitForURL((url) => url.pathname === "/register/executor");
  await expect(page.getByRole("navigation", { name: shell.navLabel })).toBeVisible();
  if (info.project.name === "mobile") {
    await expect(page.locator("[data-focus-bar]")).toHaveCount(0);
    await expect(page.locator("[data-tab-bar]")).toBeVisible();
  } else {
    await expect(page.getByRole("button", { name: shell.profileMenu })).toBeVisible();
    await expect(page.locator("[data-top-bar]").getByRole("button", { name: shell.logout, exact: true })).toHaveCount(0);
  }

  // Имя хранит identity: вход после пересева web (имени в проекции нет) приносит его обратно — шага имени нет.
  await context.clearCookies();
  await forgetNameInWeb(phone.digits);
  await loginV2(page, phone.typed);
  await expect(page).toHaveURL(/\/$/);
  await expect(heading(page, ru.app.buyer.home.title("Ерлан"))).toBeVisible();
});

test("вошедший с непройденными шагами не застревает: главная и каталог уводят на шаг с возвратом туда же", async ({ page }) => {
  await signInNewcomer(page);
  await page.getByText(consent.agree, { exact: true }).click();
  await primary(page, consent.submit).click();
  await expect(heading(page, welcome.title)).toBeVisible();

  /** Адрес сейчас: путь и параметр возврата. */
  const where = () => {
    const url = new URL(page.url());
    return { path: url.pathname, next: url.searchParams.get("next") };
  };

  await open(page, "/");
  await expect(heading(page, welcome.title)).toBeVisible();
  expect(where()).toEqual({ path: "/welcome", next: "/" });

  const catalog = "/catalog?type=kitchen";
  await open(page, catalog);
  await expect(heading(page, welcome.title)).toBeVisible();
  expect(where()).toEqual({ path: "/welcome", next: catalog });

  // Пройдя шаги, человек возвращается в каталог с тем же фильтром.
  await passOnboarding(page);
  const back = new URL(page.url());
  expect(back.pathname + back.search).toBe(catalog);
});

test("прошедший онбординг: обычная оболочка — вкладки на телефоне, разделы и меню профиля на компьютере; выход через меню", async ({
  page,
}, info) => {
  await loginV2(page, freshPhone().typed);
  await passOnboarding(page);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("navigation", { name: shell.navLabel })).toBeVisible();
  if (info.project.name === "mobile") {
    await expect(page.locator("[data-tab-bar]")).toBeVisible();
    await expect(page.locator("[data-focus-bar]")).toHaveCount(0);
    return;
  }
  await expect(page.locator("[data-tab-bar]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: shell.logout, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: shell.profileMenu }).click();
  await page.getByRole("menuitem", { name: shell.logout }).click();
  await expect(page).toHaveURL(/\/login$/);
  // Экран входа: «Войти» в шапке компьютера нет (человек уже на входе).
  await expect(heading(page, login.role.title)).toBeVisible();
  await expect(page.locator("[data-top-bar]").getByRole("link", { name: shell.nav.login, exact: true })).toHaveCount(0);
});

test("согласие на маленьком экране 320×568: отметка видна и не перекрыта кнопкой в доке", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await loginV2(page, freshPhone().typed);
  await expect(page).toHaveURL(/\/consent/);
  const agree = page.getByText(ru.app.onboarding.consent.agree, { exact: true });
  await agree.scrollIntoViewIfNeeded();
  await expect(agree).toBeVisible();
  // Центр подписи отметки — сама подпись или её флажок, а не панель с кнопкой поверх содержимого.
  const covered = await agree.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && !el.closest("label")?.contains(hit);
  });
  expect(covered).toBe(false);
});
