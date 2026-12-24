import { expect, test, type Page } from "@playwright/test";
import { ru } from "@/i18n/ru";
import { freshPhone, open, readShownCode } from "./support";

/**
 * Вход в новом интерфейсе: роль → номер → код → первый обязательный шаг (согласие; пока на его месте заглушка раздела).
 * Номера каждый раз новые: identity стенда отвечает «слишком часто» на повтор кода раньше минуты и ограничивает новые номера
 * суточным потолком на префикс (первые 6 цифр) — случайные цифры разносят номера по префиксам. Сценарии создают
 * пользователей в identity стенда и в базе e2e; пересев не нужен. Подписи — только из ru.
 */

const t = ru.app.login;
const shell = ru.app.shell;

/** Ровно один `<h1>` и не больше одного главного действия на экране. */
async function expectScreenRules(page: Page) {
  await expect(page.locator("h1")).toHaveCount(1);
  expect(await page.locator("[data-primary-action]").count()).toBeLessThanOrEqual(1);
}

/** Адрес страницы ровно `path` (путь со строкой запроса) на любом хосте. */
const at = (path: string) => new RegExp(`^https?://[^/]+${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const primary = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Шаг номера: номер → «Получить код» → шаг кода; код читается из сообщения на экране. */
async function requestCode(page: Page, phone: string): Promise<string> {
  await expect(heading(page, t.phone.title)).toBeVisible();
  await page.getByLabel(t.phone.label).fill(phone);
  await primary(page, t.phone.submit).click();
  await expect(heading(page, t.code.title)).toBeVisible();
  await expect(page).toHaveURL(/[?&]step=code/);
  await expectScreenRules(page);
  return readShownCode(page);
}

/** Вход новым номером с шага номера: код с экрана → «Войти». */
async function signInFromPhoneStep(page: Page, phone: string) {
  const code = await requestCode(page, phone);
  await page.getByLabel(t.code.label).fill(code);
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
}

/**
 * Вошедший с непройденными первыми шагами видит сосредоточенную оболочку: в шапке «Выйти» и нет ни вкладок, ни «Войти».
 * Обычная оболочка вошедшего (вкладки, разделы, меню профиля и выход через него) появляется после всех шагов — её
 * проверяет onboarding.spec.ts, сценарий «прошедший онбординг: обычная оболочка…».
 */
async function expectSignedIn(page: Page) {
  await expect(page.getByRole("button", { name: shell.logout, exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: shell.navLabel })).toHaveCount(0);
  await expect(page.getByRole("link", { name: shell.nav.login, exact: true })).toHaveCount(0);
}

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
});

test("новый номер: роль → номер → код → согласие; вошедшего вход перенаправляет", async ({ page }) => {
  const phone = freshPhone();
  await open(page, "/login");
  await expect(heading(page, t.role.title)).toBeVisible();
  // На входе счётчика шагов нет (он только в анкете после входа).
  await expect(page.getByText(/Шаг \d из|Анкета: шаг/)).toHaveCount(0);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expectScreenRules(page);
  // «Я покупатель» выбран сразу; в доке одна кнопка, «Уже регистрировались? Войти по номеру» — ссылка.
  await expect(page.getByRole("radio", { name: t.role.client })).toBeChecked();
  await expect(page.locator("[data-action-dock]").getByRole("link")).toHaveCount(0);
  await expect(page.locator("[data-action-dock]").getByRole("button")).toHaveCount(1);

  await page.getByText(t.role.executor, { exact: true }).click();
  await primary(page, t.role.submit).click();
  await expect(page).toHaveURL(/\/login\?step=phone$/);
  await expect(page.getByLabel(t.phone.label)).toBeFocused();
  await expectScreenRules(page);

  await signInFromPhoneStep(page, phone.typed);
  await expect(page).toHaveURL(/\/consent$/);
  await expectSignedIn(page);
  // Номер и код не попадали в адрес ни на одном шаге.
  expect(page.url()).not.toContain(phone.digits);

  // Вошедший на экране входа — сразу на следующий шаг.
  await open(page, "/login");
  await expect(page).toHaveURL(/\/consent$/);
});

test("неверный код: ошибка у поля; «Назад» возвращает к номеру, номер сохранён", async ({ page }) => {
  const phone = freshPhone();
  await open(page, "/login");
  // «Уже регистрировались? Войти по номеру» — кнопка: действие забывает прежний выбор роли и ведёт на шаг номера.
  await page.getByRole("button", { name: t.role.haveAccount }).click();
  await expect(page).toHaveURL(/\/login\?step=phone$/);

  const code = await requestCode(page, phone.typed);
  const field = page.getByLabel(t.code.label);
  await field.fill(code === "000000" ? "111111" : "000000");
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
  await expect(page.getByText(ru.identity.otp.errors.wrongCode(4))).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/[?&]step=code/);

  // Повтор кода до конца отсчёта — строка текста, а не кнопка.
  await expect(page.getByText(new RegExp(`^${t.code.resend} через \\d:\\d\\d$`))).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(`^${t.code.resend}`) })).toHaveCount(0);

  // Ссылки «Изменить номер» нет: к номеру ведёт «Назад» (её подпись — название шага номера).
  await page.getByRole("link", { name: new RegExp(t.code.backLabel) }).click();
  await expect(heading(page, t.phone.title)).toBeVisible();
  await expect(page).toHaveURL(/\/login\?step=phone$/);
  // В поле — номер без приставки «+7» (она стоит в поле отдельно): «700 123 45 67».
  await expect(page.getByLabel(t.phone.label)).toHaveValue(phone.typed.replace(/^\+7 /, ""));
  expect(page.url()).not.toContain(phone.digits);

  // «Назад» браузера возвращает на шаг кода с тем же номером.
  await page.goBack();
  await expect(heading(page, t.code.title)).toBeVisible();
  await expect(page.getByText(t.code.sentTo(phone.typed))).toBeVisible();
});

test("перезагрузка шага кода без отправленного кода — шаг номера", async ({ page }) => {
  await open(page, "/login?step=code");
  await expect(heading(page, t.phone.title)).toBeVisible();
  await expect(page).toHaveURL(/\/login\?step=phone$/);
});

test("next на адрес v2 переносится через вход на первый шаг; чужой next отбрасывается", async ({ page, context }) => {
  const next = "/about";
  await open(page, `/login?${new URLSearchParams({ next })}`);
  await primary(page, t.role.submit).click();
  await expect(page).toHaveURL(at(`/login?${new URLSearchParams({ step: "phone", next })}`));
  await signInFromPhoneStep(page, freshPhone().typed);
  await expect(page).toHaveURL(at(`/consent?${new URLSearchParams({ next })}`));

  // Вошедший с безопасным next — тоже туда (через первый обязательный шаг).
  await open(page, `/login?${new URLSearchParams({ next })}`);
  await expect(page).toHaveURL(at(`/consent?${new URLSearchParams({ next })}`));

  await context.clearCookies();
  await open(page, `/login?${new URLSearchParams({ step: "phone", next: "https://evil.example/" })}`);
  await signInFromPhoneStep(page, freshPhone().typed);
  await expect(page).toHaveURL(/\/consent$/);
});

test("«Заказать мебель» на главной ведёт через вход к заявке; оферта у кода открывается рядом, шаг кода не теряется", async ({ page, context }) => {
  await open(page, "/");
  await page.locator("[data-primary-action]").first().click();
  await expect(heading(page, t.role.title)).toBeVisible();
  await primary(page, t.role.submit).click();
  await expect(page).toHaveURL(at(`/login?${new URLSearchParams({ step: "phone", next: "/requests/new" })}`));

  const code = await requestCode(page, freshPhone().typed);
  const [offer] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: t.code.terms.link }).click()]);
  await expect(offer).toHaveURL(/\/offer$/);
  await offer.close();
  await expect(heading(page, t.code.title)).toBeVisible();

  await page.getByLabel(t.code.label).fill(code);
  await expect(page).toHaveURL(at(`/consent?${new URLSearchParams({ next: "/requests/new" })}`));
});

test("выбор запоминается: вернувшись к первому шагу, видишь «Я мастер»", async ({ page }) => {
  await open(page, "/login");
  await page.getByText(t.role.executor, { exact: true }).click();
  await primary(page, t.role.submit).click();
  await expect(heading(page, t.phone.title)).toBeVisible();
  await page.getByRole("link", { name: `${ru.app.kit.back}: ${t.phone.backLabel}` }).click();
  await expect(heading(page, t.role.title)).toBeVisible();
  await expect(page.getByRole("radio", { name: t.role.executor })).toBeChecked();
  // Новая загрузка страницы — выбор из cookie.
  await open(page, "/login");
  await expect(page.getByRole("radio", { name: t.role.executor })).toBeChecked();
});

test("выход ведёт на вход v2", async ({ page }) => {
  await open(page, "/login?step=phone");
  await signInFromPhoneStep(page, freshPhone().typed);
  await expectSignedIn(page);

  await page.getByRole("button", { name: shell.logout, exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(heading(page, t.role.title)).toBeVisible();
});

test("перезагрузка на шаге кода: тот же шаг и тот же номер, код из SMS впускает; после входа номера во вкладке нет", async ({ page }) => {
  const phone = freshPhone();
  await open(page, "/login?step=phone");
  const code = await requestCode(page, phone.typed);

  // Телефон выгрузил вкладку, пока человек читал SMS: номер заново вводить не нужно (sent-memory.ts).
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(heading(page, t.code.title)).toBeVisible();
  await expect(page.getByText(t.code.sentTo(phone.typed))).toBeVisible();
  expect(page.url()).not.toContain(phone.digits);
  await expectScreenRules(page);

  await page.getByLabel(t.code.label).fill(code);
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
  await expect(page).toHaveURL(/\/consent$/);
  expect(await page.evaluate(() => JSON.stringify(window.sessionStorage))).not.toContain(phone.digits.slice(-10));
});

test("повторный запрос кода на тот же номер — снова шаг кода без отказа «слишком часто», действующий код впускает", async ({ page }) => {
  const phone = freshPhone();
  await open(page, "/login?step=phone");
  const code = await requestCode(page, phone.typed);

  await open(page, "/login?step=phone");
  await expect(heading(page, t.phone.title)).toBeVisible();

  await page.getByLabel(t.phone.label).fill(phone.typed);
  await primary(page, t.phone.submit).click();
  await expect(heading(page, t.code.title)).toBeVisible();
  await expect(page.getByText(ru.identity.otp.errors.tooOften)).toHaveCount(0);
  // Не зависит от длины паузы identity между кодами: пауза не прошла — «код уже отправлен», действует прежний код;
  // прошла (на стенде она короткая) — выдан новый код, он показан на экране.
  const alreadySent = (await page.getByText(t.code.alreadySent).count()) > 0;
  const valid = alreadySent ? code : await readShownCode(page);
  await page.getByLabel(t.code.label).fill(valid);
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
  await expect(page).toHaveURL(/\/consent$/);
});

test("экраны входа: в шапке компьютера нет «Войти», на телефоне вкладка «Войти» активна; на главной кнопка есть", async ({ page }) => {
  await open(page, "/login");
  const desktop = (await page.locator("html").getAttribute("data-device")) === "desktop";
  if (desktop) {
    await expect(page.locator("[data-top-bar]").getByRole("link", { name: shell.nav.login, exact: true })).toHaveCount(0);
    await open(page, "/");
    await expect(page.locator("[data-top-bar]").getByRole("link", { name: shell.nav.login, exact: true })).toBeVisible();
  } else {
    await expect(page.locator("[data-tab-bar]").getByRole("link", { name: shell.nav.login, exact: true })).toHaveAttribute("aria-current", "page");
  }
});
