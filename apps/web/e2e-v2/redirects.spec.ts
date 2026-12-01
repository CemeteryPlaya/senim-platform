import { expect, test } from "@playwright/test";

/**
 * Старые адреса нового интерфейса (`/v2/...`, закладки и ссылки из уже отправленных уведомлений) после переключения
 * (этап 6) ведут на корневые: постоянная переадресация 308 с той же строкой запроса, якорь браузер переносит сам
 * (Review Focus 1). `/v2x` — другой путь (404), API `/api/v2/...` — без переадресации. Правила — next.config.ts,
 * сопоставление — test/redirects.test.ts. Данных не меняет.
 */

test("/v2/deals/42?tab=money — 308 на /deals/42?tab=money", async ({ request }) => {
  const res = await request.get("/v2/deals/42?tab=money", { maxRedirects: 0 });
  expect(res.status()).toBe(308);
  expect(res.headers().location).toBe("/deals/42?tab=money");
});

test("/v2 — 308 на главную", async ({ request }) => {
  const res = await request.get("/v2", { maxRedirects: 0 });
  expect(res.status()).toBe(308);
  expect(res.headers().location).toBe("/");
});

test("/v2/ и /v2/help?x=1#how в браузере — корневой адрес, запрос и якорь сохранены", async ({ page }) => {
  await page.goto("/v2/");
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
  await page.goto("/v2/help?x=1#how");
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/help\?x=1#how$/);
  await expect(page.locator("h1")).toHaveCount(1);
});

for (const path of ["/v2//example.com", "/v2/%2F%2Fexample.com", "/v2/%5Cexample.com"]) {
  test(`${path} — переадресация остаётся на этом сайте: Location с «/», не с «//»`, async ({ request }) => {
    const res = await request.get(path, { maxRedirects: 0 });
    expect([301, 307, 308]).toContain(res.status());
    const location = res.headers().location ?? "";
    expect(location.startsWith("/"), location).toBe(true);
    expect(location.startsWith("//"), location).toBe(false);
    expect(location.startsWith("/\\"), location).toBe(false);
  });
}

test("/v2x — не переадресуется: «Страница не найдена»", async ({ request }) => {
  const res = await request.get("/v2x", { maxRedirects: 0 });
  expect(res.status()).toBe(404);
});

test("/api/v2/healthz — как раньше, без переадресации", async ({ request }) => {
  const res = await request.get("/api/v2/healthz", { maxRedirects: 0 });
  expect([200, 503]).toContain(res.status());
  expect(res.headers().location).toBeUndefined();
});
