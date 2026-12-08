import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ru } from "@/i18n/ru";
import { CLIENTS } from "@/seed/data";
import { DEFAULT_FURNITURE_TYPES } from "@/verticals/furniture";
import { loginV2, open } from "./support";

/**
 * Браузерные шаги дымовой проверки стенда на VPS (deploy/vps/smoke.sh, конфиг playwright.vps-smoke.config.ts). Вход и
 * заявки — Server Actions, поэтому шаги идёт браузер, а не curl. Шаг — SMOKE_STEP; номера созданных черновиков сценарий
 * пишет в `<SMOKE_DIR>/out/<имя>.id`, а записи в базе (IP события request.created, наличие заявки) проверяет smoke.sh.
 *   first          — вход засеянного покупателя; черновик с CF-Connecting-IP и чужим X-Forwarded-For (cf.id), затем
 *                    черновик только с X-Forwarded-For (xff.id);
 *   second         — ещё один черновик (second.id) — после набора копий, до restore;
 *   after-restore  — после restore: в «Моих заявках» черновик cf.id есть, second.id — нет.
 */

const STEP = process.env.SMOKE_STEP ?? "";
const OUT = path.join(process.env.SMOKE_DIR ?? "", "out");
const BUYER = CLIENTS.aigerim.phone;
const KITCHEN = DEFAULT_FURNITURE_TYPES[0].name;
const w = ru.app.requests.wizard;

/** IP посетителя, который Cloudflare кладёт в CF-Connecting-IP (TEST-NET-3), и подложенный клиентом X-Forwarded-For. */
const CF_IP = "203.0.113.7";
const FORGED_XFF = "1.2.3.4";

const saveId = (name: string, id: string) => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(path.join(OUT, `${name}.id`), id);
};
const readId = (name: string) => readFileSync(path.join(OUT, `${name}.id`), "utf8").trim();

/** Первый шаг мастера заявки создаёт черновик; номер — из адреса второго шага. Заголовки — на все запросы страницы. */
async function newDraft(page: Page, headers: Record<string, string>): Promise<string> {
  await page.setExtraHTTPHeaders(headers);
  await open(page, "/requests/new");
  await expect(page.getByRole("heading", { level: 1, name: w.start.title })).toBeVisible();
  await page.getByText(KITCHEN, { exact: true }).click();
  await page.getByRole("button", { name: w.next, exact: true }).click();
  await page.waitForURL(/step=segment/);
  const id = new URL(page.url()).searchParams.get("draft");
  if (!id) throw new Error("Черновик не создан: в адресе нет draft");
  return id;
}

test(`стенд на VPS: шаг «${STEP}»`, async ({ page }) => {
  await loginV2(page, BUYER);

  switch (STEP) {
    case "first":
      saveId("cf", await newDraft(page, { "CF-Connecting-IP": CF_IP, "X-Forwarded-For": FORGED_XFF }));
      saveId("xff", await newDraft(page, { "X-Forwarded-For": FORGED_XFF }));
      break;
    case "second":
      saveId("second", await newDraft(page, {}));
      break;
    case "after-restore": {
      await open(page, "/requests");
      await expect(page.getByRole("heading", { level: 1, name: ru.app.requests.list.title })).toBeVisible();
      await expect(page.locator(`a[href="/requests/new?draft=${readId("cf")}"]`)).toBeVisible();
      await expect(page.locator(`a[href="/requests/new?draft=${readId("second")}"]`)).toHaveCount(0);
      break;
    }
    default:
      throw new Error(`SMOKE_STEP: first, second или after-restore, получено «${STEP}»`);
  }
});
