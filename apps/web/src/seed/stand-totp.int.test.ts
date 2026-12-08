import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { useSeedStorage } from "../../test/factories/documents";
import { setEnv } from "../../test/factories/identity";
import { identityFake } from "../../test/stubs/identity";
import { totpNow } from "../../e2e-v2/totp";
import { ADMIN, OPERATOR, OPERATOR_TOTP_SECRET } from "./data";
import { seedStand } from "./seed";

/**
 * Стенд на VPS (спека 2026-12-07, 5.2.1): засеянные оператор и администратор получают свои секреты 2FA из `stand.vars`
 * (STAND_*_TOTP_SECRET), а не константы из репозитория. Без переменных — константы (seed.int.test.ts).
 */
const OPERATOR_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const ADMIN_SECRET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

let cleanup: () => Promise<void>;
beforeAll(async () => {
  cleanup = await useSeedStorage();
});
afterAll(async () => {
  await cleanup();
});
afterEach(() => {
  setEnv({ STAND_OPERATOR_TOTP_SECRET: undefined, STAND_ADMIN_TOTP_SECRET: undefined });
});

describe("сид стенда: секреты 2FA из STAND_*_TOTP_SECRET", () => {
  it("оператор и администратор засеваются со своими секретами; код по константе репозитория не подходит", { timeout: 120_000 }, async () => {
    setEnv({ STAND_OPERATOR_TOTP_SECRET: OPERATOR_SECRET, STAND_ADMIN_TOTP_SECRET: ADMIN_SECRET });
    await seedStand(db);

    const sent = (identityFake.calls.find((c) => c.method === "seedUsers")!.request as { users: { phone: string; totpSecretBase32?: string }[] }).users;
    expect(sent.filter((u) => u.totpSecretBase32).map((u) => [u.phone, u.totpSecretBase32])).toEqual([
      [OPERATOR.phone, OPERATOR_SECRET],
      [ADMIN.phone, ADMIN_SECRET],
    ]);

    const otp = await identityFake.client.requestOtp({ phone: OPERATOR.phone, idempotencyKey: "stand-op-otp" });
    const token = "t".repeat(43);
    await identityFake.client.verifyOtp({ phone: OPERATOR.phone, code: otp.shownCode, sessionToken: token, idempotencyKey: "stand-op-verify" });
    await expect(
      identityFake.client.verifySecondFactor({ sessionToken: token, code: totpNow(OPERATOR_TOTP_SECRET), idempotencyKey: "stand-op-mfa-const" }),
    ).rejects.toThrow();
    const verified = await identityFake.client.verifySecondFactor({ sessionToken: token, code: totpNow(OPERATOR_SECRET), idempotencyKey: "stand-op-mfa" });
    expect(verified.session?.mfaVerifiedAt).toBeDefined();
  });
});
