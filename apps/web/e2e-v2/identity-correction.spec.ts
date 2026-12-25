import { expect, test, type Page } from "@playwright/test";
import { ru } from "@/i18n/ru";
import { IIN_MASK } from "@/kit/mask-logic";
import { OPERATOR, OPERATOR_TOTP_SECRET } from "@/seed/data";
import { passOperatorTotpV2 } from "./operator-support";
import { confirmEmail, freshIin, freshPhone, loginV2, open, passOnboarding } from "./support";

/**
 * Мастер ошибся в ИИН (ADR-021): анкета уходит с неверным номером → оператор открывает полный ИИН, сверяет и отклоняет →
 * мастер видит, что исправить можно и ИИН, указывает другой и отправляет снова → у оператора уже новый номер, у мастера в
 * «Моих данных» — его последние 4 цифры. До нажатия полного номера в разметке страницы оператора нет. Человек, номера и
 * почта каждый раз новые: пересев не нужен, анкета остаётся в очереди на проверке.
 */

const t = ru.app.masterRegister;
const q = ru.app.operatorQueues;
const check = ru.app.operator.identityCheck;
const PATH = "/register/executor";
const REASON = "ИИН не совпадает с удостоверением";

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Карточка мастера у оператора: полный номер — только после нажатия «Показать ИИН полностью». */
async function expectOperatorSees(page: Page, iin: string): Promise<void> {
  await expect(button(page, check.show)).toBeVisible();
  expect(await page.content()).not.toContain(iin);
  await button(page, check.show).click();
  await expect(page.getByText(iin, { exact: true })).toBeVisible();
  await expect(page.getByText(check.logged)).toBeVisible();
  await button(page, check.hide).click();
  await expect(page.getByText(iin, { exact: true })).toHaveCount(0);
}

test("неверный ИИН: оператор видит номер полностью и отклоняет, мастер указывает другой, оператор видит новый", async ({ page, browser }, info) => {
  test.setTimeout(300_000);
  const wrong = freshIin();
  const right = freshIin();
  const fullName = `Нурланов Арман ${["Серикович", "Маратович", "Болатович"][Math.floor(Math.random() * 3)]}`;

  // ── 1. Мастер: анкета с неверным номером ──
  await loginV2(page, freshPhone().typed, { role: "executor" });
  await passOnboarding(page, { name: "Арман" });
  await page.waitForURL((url) => url.pathname === PATH);
  await open(page, `/email?${new URLSearchParams({ next: PATH })}`);
  await confirmEmail(page);
  await page.waitForURL((url) => url.pathname === PATH);
  await page.getByText(t.form.legalForms.SELF_EMPLOYED, { exact: true }).click();
  await button(page, t.next).click();
  await page.getByLabel(t.name.legalName.SELF_EMPLOYED).fill(fullName);
  await page.getByLabel(ru.identity.registration.ownIinLabel).fill(wrong);
  await button(page, t.next).click();
  await page.getByLabel(t.place.city, { exact: true }).fill("Шымкент");
  await page.getByLabel(t.place.experience).fill("3");
  await button(page, t.next).click();
  await button(page, t.submit).click();
  await expect(page.getByText(t.status.pending.mistake)).toBeVisible();

  // ── 2. Оператор: сверка и отказ ──
  const { baseURL, locale, timezoneId } = info.project.use;
  const staff = await browser.newContext({ baseURL, locale, timezoneId });
  const desk = await staff.newPage();
  await loginV2(desk, OPERATOR.phone);
  await passOperatorTotpV2(desk, OPERATOR_TOTP_SECRET);
  await open(desk, "/operator/executors?status=PENDING");
  // Новая анкета — последняя в таблице; номер исполнителя уникален, имя — нет: ищем по 4 цифрам её ИИН.
  await desk.getByRole("row").filter({ hasText: fullName }).filter({ hasText: wrong.slice(-4) }).getByRole("link").click();
  await expect(desk.getByRole("heading", { level: 1 })).toContainText(fullName);
  await expectOperatorSees(desk, wrong);
  await button(desk, q.executors.card.review.reject.open).click();
  const window = desk.getByRole("dialog", { name: q.executors.card.review.reject.title });
  await window.getByLabel(q.executors.card.review.reject.reason).fill(REASON);
  await window.getByRole("button", { name: q.executors.card.review.reject.submit, exact: true }).click();
  await expect(desk.getByText(q.executors.card.review.reject.done)).toBeVisible();

  // ── 3. Мастер: отказ → другой ИИН ──
  await open(page, PATH);
  await expect(page.getByText(t.status.rejected.reason(REASON))).toBeVisible();
  await expect(page.getByText(t.status.rejected.canFixIdentity)).toBeVisible();
  await page.getByRole("link", { name: t.status.rejected.action, exact: true }).click();
  await expect(heading(page, t.steps.form)).toBeVisible();
  await button(page, t.next).click();
  await expect(heading(page, t.steps.name)).toBeVisible();
  await expect(page.getByText(t.check.masked(wrong.slice(-4)))).toBeVisible();
  await button(page, t.name.ownIinReplace).click();
  const field = page.getByLabel(t.name.ownIinNew);
  await expect(field).toBeFocused();
  // Открытое поле пустым не пропускают; «Оставить прежний» возвращает строку с 4 цифрами.
  await button(page, t.next).click();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await button(page, t.name.ownIinKeep(wrong.slice(-4))).click();
  await expect(field).toHaveCount(0);
  await expect(page.getByText(ru.identity.clientIdentity.iinRequired, { exact: true })).toHaveCount(0);
  await button(page, t.name.ownIinReplace).click();
  await field.fill(right);
  await expect(field).toHaveValue(IIN_MASK.format(right));
  await button(page, t.next).click();
  await expect(heading(page, t.steps.place)).toBeVisible();
  await button(page, t.next).click();
  await expect(page.getByText(t.check.masked(right.slice(-4)))).toBeVisible();
  await button(page, t.submit).click();
  await expect(page.getByText(t.status.pending.now)).toBeVisible();
  await open(page, "/profile/data");
  await expect(page.getByText(ru.app.profile.data.iinMasked(right.slice(-4)))).toBeVisible();
  expect(await page.content()).not.toContain(right);

  // ── 4. Оператор: в той же карточке — новый номер ──
  await open(desk, desk.url());
  await expectOperatorSees(desk, right);
  await staff.close();
});
