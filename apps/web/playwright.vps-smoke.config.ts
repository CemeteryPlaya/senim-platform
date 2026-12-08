import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * Браузерные шаги дымовой проверки стенда на VPS (deploy/vps/smoke.sh): готовый стенд в docker compose за edge с TLS и
 * клиентским сертификатом «origin pull» (вместо Cloudflare). Сервер не запускается (без webServer); в обычный прогон
 * e2e сценарий не входит (playwright.v2.config.ts его игнорирует). Шаг сценария и каталог проверки задаёт smoke.sh:
 *   SMOKE_STEP=<шаг> SMOKE_DIR=<каталог проверки> npx playwright test -c playwright.vps-smoke.config.ts
 * Сертификаты — `<SMOKE_DIR>/pki/client.pem` и `client-key.pem` (их выпускает smoke.sh).
 */
const BASE_URL = process.env.SMOKE_BASE_URL ?? "https://127.0.0.1:8443";
const SMOKE_DIR = process.env.SMOKE_DIR;
if (!SMOKE_DIR) throw new Error("Задайте SMOKE_DIR — каталог дымовой проверки (его создаёт deploy/vps/smoke.sh)");
const PKI = path.join(SMOKE_DIR, "pki");

export default defineConfig({
  testDir: "./e2e-v2",
  testMatch: "vps-smoke.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  // production-сборка за TLS: первые страницы — без компиляции, но вход идёт через mesh и identity.
  timeout: 120_000,
  expect: { timeout: 30_000 },
  outputDir: path.join(SMOKE_DIR, "playwright"),
  use: {
    ...devices["Desktop Chrome"],
    baseURL: BASE_URL,
    // Сертификат edge выпущен «Origin CA» проверки, которой браузер не доверяет.
    ignoreHTTPSErrors: true,
    clientCertificates: [{ origin: new URL(BASE_URL).origin, certPath: path.join(PKI, "client.pem"), keyPath: path.join(PKI, "client-key.pem") }],
    locale: "ru-RU",
    timezoneId: "Asia/Almaty",
    trace: "retain-on-failure",
  },
});
