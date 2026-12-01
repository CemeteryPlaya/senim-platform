import { expect, test, type Page } from "@playwright/test";
import { ru } from "@/i18n/ru";
import { DEFAULT_FURNITURE_TYPES } from "@/verticals/furniture";
import { MASTERS } from "./profiles";
import { freshPhone, loginV2, open, passOnboarding } from "./support";

/**
 * Возможности Фазы 2 за флагами, выключенными по умолчанию (ADR-009; аналог e2e/13-flags-off.spec.ts для v2, спека
 * 2026-11-30, 5.7): `preContractFlows`, `inspiration`, `materialsCalculator`, `ai`, `publicShowcase` (API витрины). Экранов нет («Страница не найдена»,
 * 404) — и гостю, и вошедшему; пунктов меню нет; мастер заявки — без помощника ИИ, калькулятора и онлайн-замера.
 * Флаги, включённые по умолчанию (`reviews`, `dealPortfolio`), здесь не проверяются. Данные не меняются, кроме черновика
 * заявки нового покупателя.
 */

const w = ru.app.requests.wizard;
const sm = ru.app.buyerPreContract.wizard;
const KITCHEN = DEFAULT_FURNITURE_TYPES[0].name;

/** Адреса экранов за выключенными флагами. */
const OFF_PATHS = ["/v2/measurer", "/v2/measurer/1", "/v2/executor/measurements", "/v2/inspiration", "/v2/inspiration/1", "/v2/operator/materials"];
/** Ссылки меню и экранов на них. */
const OFF_LINKS = ["/v2/measurer", "/v2/executor/measurements", "/v2/inspiration", "/v2/operator/materials"];

async function expectNotFound(page: Page, path: string) {
  const res = await page.goto(path);
  expect(res?.status(), path).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: ru.app.shell.notFoundTitle })).toBeVisible();
}

async function expectNoLinks(page: Page) {
  for (const href of OFF_LINKS) await expect(page.locator(`a[href^="${href}"]`), href).toHaveCount(0);
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
});

test("гость: экраны за выключенными флагами — «Страница не найдена» (404), ссылок на них нет", async ({ page }) => {
  for (const path of OFF_PATHS) await expectNotFound(page, path);
  await open(page, "/v2");
  await expectNoLinks(page);
});

test("публичная витрина сделки (publicShowcase) выключена: API отвечает 404", async ({ page }) => {
  const res = await page.request.get("/api/public/deals/any-public-id");
  expect(res.status()).toBe(404);
});

test("покупатель: 404, в меню и профиле нет «Вдохновения»; мастер заявки — без ИИ, калькулятора и онлайн-замера", async ({ page }) => {
  await loginV2(page, freshPhone().typed);
  await passOnboarding(page);
  for (const path of ["/v2/inspiration", "/v2/inspiration/1", "/v2/measurer"]) await expectNotFound(page, path);
  for (const path of ["/v2", "/v2/profile"]) {
    await open(page, path);
    await expectNoLinks(page);
    await expect(page.getByRole("link", { name: ru.app.shell.nav.inspiration })).toHaveCount(0);
  }

  // Шаг 1 без черновика: ни «как замерить», ни помощника.
  await open(page, "/v2/requests/new");
  await expect(page.getByRole("heading", { level: 1, name: w.start.title })).toBeVisible();
  await expect(page.getByText(sm.lead)).toHaveCount(0);
  await page.getByText(KITCHEN, { exact: true }).click();
  await button(page, w.next).click();
  await page.waitForURL(/step=segment/);

  // Шаг «Уровень»: нет вилки по материалам (подсказка уровня — правила вертикали, она без флага, как в v1).
  await expect(page.getByRole("heading", { level: 1, name: w.segment.title })).toBeVisible();
  await expect(page.getByText(/Примерно по материалам/)).toHaveCount(0);

  // Шаг 1 с черновиком: помощника «Опишите своими словами» нет; в размерах и материалах нет строки калькулятора и «как замерить».
  const draft = new URL(page.url()).searchParams.get("draft");
  await open(page, `/v2/requests/new?draft=${draft}&step=start`);
  await expect(page.getByRole("heading", { level: 1, name: w.start.title })).toBeVisible();
  await expect(page.getByText(w.ai.describe.title)).toHaveCount(0);
  await button(page, w.start.more).click();
  await expect(page.getByText(w.start.sizeLegend, { exact: true })).toBeVisible();
  await expect(page.getByText(w.start.calculatorHint)).toHaveCount(0);
  await expect(page.getByText(sm.howTitle)).toHaveCount(0);
  expect(await page.locator("[data-primary-action]").count()).toBeLessThanOrEqual(1);
});

test("мастер: «Замеры» — 404, пункта и ссылок нет", async ({ page }) => {
  await loginV2(page, MASTERS.erlan, { role: "executor" });
  await passOnboarding(page);
  await expectNotFound(page, "/v2/executor/measurements");
  for (const path of ["/v2", "/v2/profile", "/v2/executor/requests"]) {
    await open(page, path);
    await expectNoLinks(page);
  }
});
