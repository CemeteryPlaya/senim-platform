import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { ru } from "@/i18n/ru";
import { OPERATOR, OPERATOR_TOTP_SECRET } from "@/seed/data";
import { passOperatorTotpV2 } from "./operator-support";
import { loginV2, open } from "./support";

/**
 * Оператор в v2 (этап 5): вход засеянным оператором как у всех — номер, код с экрана, затем код из приложения по секрету
 * стенда (исключений 2FA нет). Дальше только чтение: каждый раздел меню открывается своей страницей v2 (не заглушкой
 * «раздел переносится»), с заголовком, не шире окна (таблицы прокручиваются внутри своей области) и не больше чем с одной
 * главной кнопкой. Поиск сделки: номер — в адресе, имя — нет. Данные не меняются: проекты mobile и desktop, без пересева.
 */

/** Разделы меню оператора (как в `operatorNav`): путь и заголовок страницы. Цены материалов — за флагом, здесь не проверяются. */
const SECTIONS: readonly string[] = [
  "/operator",
  "/operator/money",
  "/operator/kyc",
  "/operator/consents",
  "/operator/executors",
  "/operator/disputes",
  "/operator/requests",
  "/operator/deals",
  "/operator/income",
  "/operator/report",
  // Реестр субмерчантов — за флагом, включённым в e2e-v2/web-server.ts (ADR-017).
  "/operator/submerchants",
  "/operator/audit",
  "/operator/furniture-types",
  "/operator/settings",
];

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  page = await context.newPage();
  await loginV2(page, OPERATOR.phone);
  await passOperatorTotpV2(page, OPERATOR_TOTP_SECRET);
  await expect(page).toHaveURL(/\/operator\/?$/);
});

test.afterAll(async () => {
  await context.close();
});

test("вход оператора требует код из приложения: без него кабинет не открывается", async ({ browser }) => {
  const fresh = await browser.newContext();
  const other = await fresh.newPage();
  await loginV2(other, OPERATOR.phone);
  await expect(other).toHaveURL(/\/operator\/mfa/);
  await open(other, "/operator/money");
  await expect(other).toHaveURL(/\/operator\/mfa/);
  await fresh.close();
});

for (const path of SECTIONS) {
  test(`${path}: страница с заголовком, не шире окна, не больше одной главной кнопки`, async () => {
    await open(page, path);
    await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, "\\/")}\\/?(\\?.*)?$`));
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    expect(await page.locator("[data-primary-action]:visible").count()).toBeLessThanOrEqual(1);
  });
}

test("поиск сделки: по номеру — адресом, по имени — без имени в адресе", async () => {
  const t = ru.app.operatorDeals.list;
  await open(page, "/operator/deals");
  await page.getByLabel(t.number, { exact: true }).fill("10");
  await page.getByRole("button", { name: t.find, exact: true }).first().click();
  await expect(page).toHaveURL(/\/operator\/deals\?deal=10$/);
  await expect(page.getByRole("table").getByRole("link")).toHaveCount(1);

  await open(page, "/operator/deals");
  await page.getByLabel(t.search.label, { exact: true }).fill("Смирнова Ольга");
  await page.getByLabel(t.search.label, { exact: true }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: t.search.found(2) })).toBeVisible();
  await expect(page).toHaveURL(/\/operator\/deals$/);
});
