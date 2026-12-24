import { afterEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/platform/env";
import { storageByName } from "./registry";

// Реквизиты организации заполнены: тест про файлы сида, а не про company.ts (его проверяет env.test.ts).
vi.mock("@/config/company", async (original) => ({ ...(await original<typeof import("@/config/company")>()), missingCompanyFields: () => [] }));

const KEY = Buffer.alloc(32, 1).toString("base64");
/** Минимальное рабочее окружение пилота (APP_ENV=prod): как в env.test.ts. */
const PROD = {
  NODE_ENV: "production",
  APP_ENV: "prod",
  DATABASE_URL: "postgresql://x",
  APP_URL: "https://app.example.kz",
  PII_ENCRYPTION_KEY: KEY,
  PII_HASH_KEY: Buffer.alloc(32, 2).toString("base64"),
  FILE_URL_SECRET: "f".repeat(32),
  CRON_SECRET: "c".repeat(32),
  SMS_PROVIDER: "smsc",
  SMSC_API_KEY: "k",
  SIGNATURE_PROVIDER: "sigex",
  SIGEX_TLS_CERT_FILE: "/s/c",
  SIGEX_TLS_KEY_FILE: "/s/k",
  TRUST_PROXY: "true",
} as const;

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

describe("storageByName: файлы сида (static)", () => {
  it("при APP_ENV=prod недоступны — ошибка называет провайдер", async () => {
    Object.assign(process.env, PROD);
    resetEnvCache();
    await expect(storageByName("static")).rejects.toThrow(/static/);
  });

  it("при APP_ENV=dev читаются из public/", async () => {
    Object.assign(process.env, { APP_ENV: "dev", DATABASE_URL: "postgresql://x" });
    resetEnvCache();
    await expect(storageByName("static")).resolves.toHaveProperty("delete");
  });
});
