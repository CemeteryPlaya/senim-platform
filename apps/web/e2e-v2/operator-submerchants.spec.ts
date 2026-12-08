import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { ru } from "@/i18n/ru";
import { OPERATOR, OPERATOR_TOTP_SECRET } from "@/seed/data";
import { readXlsx } from "../test/xlsx";
import { passOperatorTotpV2 } from "./operator-support";
import { loginV2, open } from "./support";
import { TOTP_PERIOD_S, totpNow, totpStep } from "./totp";

/**
 * Реестр субмерчантов (ADR-017; флаг включён в e2e-v2/web-server.ts): оператор входит с кодом из приложения, открывает
 * реестр (мастера сида — без открытых номеров на экране), вводит код и получает файл xlsx. Один код принимается один раз:
 * перед выгрузкой ждём следующий шаг TOTP после кода входа. Данные не меняются (пишется только журнал аудита).
 */

const t = ru.app.operatorDeals.submerchants;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Дождаться шага TOTP позже `step`: код входа уже принят, тот же код выгрузка не примет (mfa_code_reused). */
async function nextTotpStep(step: number): Promise<void> {
  while (totpStep() <= step) await new Promise((resolve) => setTimeout(resolve, ((TOTP_PERIOD_S - ((Date.now() / 1000) % TOTP_PERIOD_S)) + 0.5) * 1000));
}

test("оператор с кодом из приложения скачивает реестр субмерчантов (xlsx)", async ({ page }) => {
  test.setTimeout(150_000);
  await loginV2(page, OPERATOR.phone);
  await passOperatorTotpV2(page, OPERATOR_TOTP_SECRET);
  const loginStep = totpStep();

  await open(page, "/operator/submerchants");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: t.title })).toBeVisible();
  // На экране — только последние 4 символа номеров («…0100»): таблица на компьютере, карточки на телефоне.
  await expect(main.getByText(/^…\w{4}$/).filter({ visible: true }).first()).toBeVisible();
  expect(await page.locator("[data-primary-action]:visible").count()).toBe(1);

  await nextTotpStep(loginStep);
  await page.getByLabel(t.codeLabel).fill(totpNow(OPERATOR_TOTP_SECRET));
  const [download, response] = await Promise.all([
    page.waitForEvent("download"),
    page.waitForResponse((r) => r.url().endsWith("/operator/submerchants/xlsx") && r.request().method() === "POST"),
    page.getByRole("button", { name: t.download }).click(),
  ]);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe(XLSX);
  expect(download.suggestedFilename()).toMatch(/^senim-submerchants-\d{4}-\d{2}-\d{2}\.xlsx$/);

  const book = readXlsx(new Uint8Array(await readFile(await download.path())));
  const sheet = ru.operator.submerchants.sheet;
  expect(book.sheets).toEqual([sheet]);
  const rows = book.rows(sheet);
  expect(rows[0]).toEqual([...ru.operator.submerchants.columns]);
  expect(rows.length).toBeGreaterThan(1);
  // Экран остался на месте: файл пришёл вложением.
  await expect(page).toHaveURL(/\/operator\/submerchants$/);
});
