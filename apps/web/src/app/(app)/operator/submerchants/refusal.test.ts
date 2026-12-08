import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { AppError, fail } from "@/platform/errors";
import { refusalHref, refusalOf, refusalText } from "./refusal";

const mfa = ru.identity.mfa;

const thrown = (run: () => never): unknown => {
  try {
    run();
  } catch (e) {
    return e;
  }
  throw new Error("не бросило");
};

describe("реестр субмерчантов: отказ кода — возврат на экран с кодом ошибки", () => {
  it("отказы identity по коду из приложения — по машинной причине; неверный код — с числом попыток", () => {
    expect(refusalOf(new AppError("VALIDATION", mfa.errors.wrongCode(3), { reason: "mfa_wrong_code", left: 3 }))).toEqual({ error: "mfa_wrong_code", left: 3 });
    expect(refusalOf(new AppError("VALIDATION", mfa.errors.reused, { reason: "mfa_code_reused" }))).toEqual({ error: "mfa_code_reused" });
    expect(refusalOf(new AppError("RATE_LIMITED", mfa.errors.tooMany, { reason: "mfa_too_many_attempts" }))).toEqual({ error: "mfa_too_many_attempts" });
    expect(refusalOf(new AppError("CONFLICT", mfa.errors.notEnrolled, { reason: "mfa_not_enrolled" }))).toEqual({ error: "mfa_not_enrolled" });
  });

  it("второй фактор не пройден (identity или сессия) — mfa_required", () => {
    expect(refusalOf(thrown(() => fail.mfaRequired()))).toEqual({ error: "mfa_required" });
  });

  it("реестр неполный (identity раскрыл не всех) — registry_incomplete; сбой identity или сервера — unavailable", () => {
    expect(refusalOf(new AppError("UNAVAILABLE", ru.operator.submerchants.incomplete, { reason: "registry_incomplete" }))).toEqual({ error: "registry_incomplete" });
    expect(refusalOf(thrown(() => fail.unavailable()))).toEqual({ error: "unavailable" });
    expect(refusalOf(thrown(() => fail.rateLimited()))).toEqual({ error: "unavailable" });
    expect(refusalOf(new Error("boom"))).toEqual({ error: "unavailable" });
  });

  it("непредвиденный код без известной причины — тоже сбой на экране, а не сырой JSON", () => {
    expect(refusalOf(thrown(() => fail.validation("x", { reason: "other" })))).toEqual({ error: "unavailable" });
    expect(refusalOf(thrown(() => fail.conflict()))).toEqual({ error: "unavailable" });
  });

  it("ошибки прав и адреса — не отказ: маршрут отвечает ими как есть", () => {
    expect(refusalOf(thrown(() => fail.forbidden()))).toBeNull();
    expect(refusalOf(thrown(() => fail.unauthenticated()))).toBeNull();
    expect(refusalOf(thrown(() => fail.consentRequired()))).toBeNull();
    expect(refusalOf(thrown(() => fail.notFound()))).toBeNull();
  });

  it("адрес возврата — экран реестра с кодом и числом попыток", () => {
    expect(refusalHref({ error: "mfa_code_reused" })).toBe("/operator/submerchants?error=mfa_code_reused");
    expect(refusalHref({ error: "mfa_wrong_code", left: 2 })).toBe("/operator/submerchants?error=mfa_wrong_code&left=2");
  });

  it("экран показывает текст из ru по коду; повтор кода — «дождитесь следующего кода»; чужой код — ничего", () => {
    expect(refusalText({ error: "code_format" })).toBe(mfa.errors.format);
    expect(refusalText({ error: "mfa_wrong_code", left: "2" })).toBe(mfa.errors.wrongCode(2));
    expect(refusalText({ error: "mfa_code_reused" })).toBe(mfa.errors.reused);
    expect(mfa.errors.reused).toMatch(/Дождитесь следующего кода/);
    expect(refusalText({ error: "mfa_too_many_attempts" })).toBe(mfa.errors.tooMany);
    expect(refusalText({ error: "mfa_not_enrolled" })).toBe(mfa.errors.notEnrolled);
    expect(refusalText({ error: "mfa_required" })).toBe(mfa.stepUp);
    expect(refusalText({ error: "registry_incomplete" })).toBe(ru.operator.submerchants.incomplete);
    expect(refusalText({ error: "unavailable" })).toBe(ru.common.errors.unavailable);
    expect(refusalText({ error: "mfa_wrong_code", left: "x" })).toBeNull();
    expect(refusalText({ error: "<script>" })).toBeNull();
    expect(refusalText({})).toBeNull();
  });
});
