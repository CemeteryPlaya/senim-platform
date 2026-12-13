import { expect, test, type Page } from "@playwright/test";
import { ru } from "@/i18n/ru";
import { confirmEmail, freshEmail, freshPhone, loginV2, open, passOnboarding, readShownCode } from "./support";

/**
 * Почта — не шаг входа (спека 2026-12-13, п. 5): обычный экран профиля в обычной оболочке, без «Шаг N из M»; адрес → код
 * из письма (код с экрана: у identity стенда заглушка отправки писем). Новый покупатель после имени — дома без почты;
 * «Указать почту» в «Контактах» → подтверждение → «Контакты» с тостом «Почта подтверждена»; с `next` — «Назад» и возврат
 * туда; двойной клик «Получить код» — один запрос; подтверждается ровно адрес, показанный на экране. Номера и адреса каждый
 * раз новые: identity стенда помнит их между прогонами. Подписи — только из ru.
 */

const t = ru.app.onboarding.email;
const profile = ru.app.profile;
const errors = ru.app.login.email.errors;
const shell = ru.app.shell;

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const primary = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const emailCode = (page: Page) => readShownCode(page, t.code.shownCode);

/** Новый покупатель после входа (согласие и имя) — дома, почты нет. */
async function newBuyer(page: Page) {
  await loginV2(page, freshPhone().typed);
  await passOnboarding(page);
  await expect(page).toHaveURL(/\/$/);
  await page.waitForLoadState("networkidle");
}

/** Экран почты (первый ввод): заголовок адреса, после загрузки скриптов. */
async function openEmail(page: Page, path = "/email") {
  await open(page, path);
  await expect(heading(page, t.address.title)).toBeVisible();
}

/** Ровно один `<h1>` и не больше одного главного действия на экране. */
async function expectScreenRules(page: Page) {
  await expect(page.locator("h1")).toHaveCount(1);
  expect(await page.locator("[data-primary-action]").count()).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
});

test("новый покупатель: почту при входе не спрашивают; «Указать почту» в «Контактах» — ошибки у полей, неверный код, подтверждение — «Контакты» с тостом", async ({
  page,
}) => {
  await newBuyer(page);

  // «Контакты»: почты нет — «Не указана» и ссылка «Указать почту».
  await open(page, "/profile/contacts");
  await expect(page.getByText(profile.contacts.email.notSet, { exact: true })).toBeVisible();
  await page.getByRole("link", { name: profile.contacts.email.add, exact: true }).click();
  await expect(heading(page, t.address.title)).toBeVisible();
  await page.waitForLoadState("networkidle");

  // Обычная оболочка: разделы, «Назад» в «Контакты», без счётчика шагов; одно главное действие.
  await expect(page).toHaveURL(/\/email$/);
  await expect(page.getByText(/Анкета: шаг/)).toHaveCount(0);
  await expectScreenRules(page);
  await expect(page.getByRole("navigation", { name: shell.navLabel })).toBeVisible();
  await expect(page.getByRole("link", { name: `${ru.app.kit.back}: ${profile.emailChange.back}` })).toBeVisible();

  // «Зачем почта» — по нажатию.
  await page.getByRole("button", { name: t.explain.label }).click();
  await expect(page.getByText(t.explain.body)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText(t.explain.body)).toHaveCount(0);

  // Пусто и неверный формат — ошибки у поля.
  const field = page.getByLabel(t.address.label);
  await primary(page, t.address.submit).click();
  await expect(page.getByText(t.errors.required)).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("erlan@");
  await primary(page, t.address.submit).click();
  await expect(page.getByText(errors.invalid)).toBeVisible();

  // Верный адрес — шаг кода; адреса почты нет в адресе страницы; фокус на поле кода.
  const email = freshEmail();
  await field.fill(email);
  await primary(page, t.address.submit).click();
  await expect(heading(page, t.code.title)).toBeVisible();
  await expect(page).toHaveURL(/\/email\?step=code$/);
  expect(page.url()).not.toContain("example.com");
  await expect(page.getByText(t.code.sentTo(email))).toBeVisible();
  await expect(page.getByLabel(t.code.label)).toBeFocused();
  // Повтор до конца отсчёта — строка текста, а не кнопка.
  await expect(page.getByText(new RegExp(`^${t.code.resend} через [01]:[0-5][0-9]$`))).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(`^${t.code.resend}`) })).toHaveCount(0);
  await expectScreenRules(page);
  const code = await emailCode(page);

  // Неверный код — у поля, с числом оставшихся попыток.
  await page.getByLabel(t.code.label).fill(code === "000000" ? "111111" : "000000");
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
  await expect(page.getByText(errors.wrongCode(4))).toBeVisible();
  await expect(page.getByLabel(t.code.label)).toHaveAttribute("aria-invalid", "true");

  // «Изменить адрес» — адрес в поле; «Назад» браузера — снова шаг кода с тем же кодом.
  await page.getByRole("link", { name: t.code.changeEmail }).click();
  await expect(page.getByLabel(t.address.label)).toHaveValue(email);
  await page.goBack();
  await expect(heading(page, t.code.title)).toBeVisible();

  // Верный код — «Контакты» с тостом «Почта подтверждена» (первая почта, не смена) и адресом.
  await page.getByLabel(t.code.label).fill(code);
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
  await expect(page).toHaveURL(/\/profile\/contacts(\?email=verified)?$/);
  await expect(page.getByText(profile.contacts.emailVerified)).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText(profile.contacts.email.confirmed, { exact: true })).toBeVisible();
});

test("экран почты с next: «Назад» туда, после подтверждения — туда же", async ({ page }) => {
  await newBuyer(page);
  const next = "/about";
  await openEmail(page, `/email?${new URLSearchParams({ next })}`);
  await expect(page.locator(`main a[href="${next}"]`)).toBeVisible();
  await confirmEmail(page);
  await expect(page).toHaveURL(new RegExp(`${next}$`));
});

test("двойной клик «Получить код» — один запрос и один код; перезагрузка шага кода — шаг адреса; повторный запрос не тупик и подтверждает почту", async ({
  page,
}) => {
  await newBuyer(page);
  await openEmail(page);

  let actions = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.headers()["next-action"]) actions += 1;
  });
  const email = freshEmail();
  await page.getByLabel(t.address.label).fill(email);
  await primary(page, t.address.submit).dblclick();
  await expect(heading(page, t.code.title)).toBeVisible();
  await expect(page.getByText(new RegExp(t.code.shownCode("\\d{6}")))).toHaveCount(1);
  await page.waitForLoadState("networkidle");
  expect(actions).toBe(1);
  const code = await emailCode(page);

  // Адрес почты живёт только в памяти страницы: после перезагрузки — шаг адреса с пустым полем.
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(heading(page, t.address.title)).toBeVisible();
  await expect(page).toHaveURL(/\/email$/);
  await expect(page.getByLabel(t.address.label)).toHaveValue("");

  // Повторный запрос на тот же адрес — не тупик и не ошибка «слишком часто», какой бы ни была пауза identity: снова шаг кода.
  // Пауза не прошла — «код уже отправлен», кода на экране нет, действует прежний; прошла — выдан новый код, он на экране.
  await page.getByLabel(t.address.label).fill(email);
  await primary(page, t.address.submit).click();
  await expect(heading(page, t.code.title)).toBeVisible();
  await expect(page.getByText(t.code.sentTo(email))).toBeVisible();
  const issued = await page.getByText(new RegExp(t.code.shownCode("\\d{6}"))).count();
  const valid = issued > 0 ? await emailCode(page) : code;
  if (issued === 0) await expect(page.getByText(t.code.alreadySent)).toBeVisible();
  await page.getByLabel(t.code.label).fill(valid);
  // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
  await expect(page).toHaveURL(/\/profile\/contacts(\?email=verified)?$/);
});

test("код на A → перезагрузка → B: подтверждается ровно показанный адрес — код от A на экране B не подтверждает ни A, ни B", async ({ page }) => {
  await newBuyer(page);
  await openEmail(page);
  const first = freshEmail();
  await page.getByLabel(t.address.label).fill(first);
  await primary(page, t.address.submit).click();
  await expect(heading(page, t.code.title)).toBeVisible();
  const codeForFirst = await emailCode(page);

  await page.reload();
  await page.waitForLoadState("networkidle");
  const second = freshEmail();
  await page.getByLabel(t.address.label).fill(second);
  await primary(page, t.address.submit).click();

  // Пауза identity не прошла: отказ у поля адреса, шага кода «для B» нет. Прошла: шаг кода для B с новым кодом.
  const refused = page.getByText(t.errors.otherAddress);
  const codeStep = heading(page, t.code.title);
  await expect(refused.or(codeStep)).toBeVisible();
  if (await codeStep.isVisible()) {
    await expect(page.getByText(t.code.sentTo(second))).toBeVisible();
    await page.getByLabel(t.code.label).fill(codeForFirst);
    // Код уходит сам после последней цифры (CodeField autoSubmit) — кнопку не нажимаем.
    await expect(page.getByLabel(t.code.label)).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(/\/email\?step=code$/);
  } else {
    await expect(page.getByLabel(t.address.label)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(t.code.sentTo(second))).toHaveCount(0);
    await expect(page.getByText(t.code.alreadySent)).toHaveCount(0);
  }

  // Ни A, ни B не подтверждены: экран почты — по-прежнему первый ввод, а в «Контактах» почты нет.
  await openEmail(page);
  await open(page, "/profile/contacts");
  await expect(page.getByText(profile.contacts.email.notSet, { exact: true })).toBeVisible();
});
