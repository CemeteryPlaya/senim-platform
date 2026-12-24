import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { ru } from "@/i18n/ru";
import { DEFAULT_FURNITURE_TYPES, SEGMENT_NAMES } from "@/verticals/furniture";
import { assertSafeDatabase } from "./safe-database";
import { freshPhone, loginV2, open, passOnboarding } from "./support";

/**
 * Большой файл доходит целиком (спека 2026-12-23-fields-photos-smsc, §5а): PDF 12 МБ в заявке сохраняется байт в байт.
 * Нужен настоящий сервер: тело запроса больше 10 МБ Next молча обрезал, а на экране стояло «Загружено». Размер — чтением
 * из базы e2e (только «senim_v2web_*»). Данные не пересеваются: покупатель и черновик новые.
 */

const w = ru.app.requests.wizard;
const SIZE = 12 * 1024 * 1024;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** PDF ровно в SIZE байт: начало и конец настоящие, между ними пробелы. */
function bigPdf(): Buffer {
  const pdf = Buffer.alloc(SIZE, " ");
  pdf.write("%PDF-1.4\n");
  pdf.write("\n%%EOF\n", SIZE - 7);
  return pdf;
}

/** Размеры сохранённых файлов дизайн-проекта покупателя: до «Дальше» файл к заявке ещё не прикреплён. */
async function designSizes(requestId: string): Promise<number[]> {
  const url = process.env.E2E_DATABASE_URL ?? "";
  assertSafeDatabase(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const { rows } = await db.query<{ size: number }>(
      `select f.size from "StoredFile" f join "Request" r on r."clientId" = f."uploadedById" where r.id = $1 and f.purpose = 'REQUEST_DESIGN'`,
      [requestId],
    );
    return rows.map((row) => row.size);
  } finally {
    await db.end();
  }
}

test("PDF 12 МБ в заявке: сохранено столько же байт, сколько отправлено", async ({ page }) => {
  // Вход и первые сборки страниц dev-сервера.
  test.setTimeout(240_000);

  await loginV2(page, freshPhone().typed);
  await passOnboarding(page);
  await open(page, "/requests/new");
  await page.getByText(DEFAULT_FURNITURE_TYPES[0].name, { exact: true }).click();
  await button(page, w.next).click();
  await page.waitForURL(/step=segment/);
  await page.getByText(SEGMENT_NAMES.COMFORT, { exact: true }).click();
  await button(page, w.next).click();
  await page.waitForURL(/step=room/);
  const requestId = new URL(page.url()).searchParams.get("draft");
  expect(requestId).toBeTruthy();

  await page.locator('input[type="file"][accept*="application/pdf"]').setInputFiles({ name: "design.pdf", mimeType: "application/pdf", buffer: bigPdf() });
  await expect(page.getByText(ru.app.kit.uploader.done)).toHaveCount(1, { timeout: 60_000 });

  expect(await designSizes(requestId!)).toEqual([SIZE]);
});
