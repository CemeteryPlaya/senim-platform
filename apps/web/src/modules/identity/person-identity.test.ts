import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { AppError } from "@/platform/errors";
import { identityRequired, isPersonError } from "./person-identity";

const t = ru.identity.clientIdentity;

describe("isPersonError — ошибки личности проходят обёртки действий к полям ФИО и ИИН", () => {
  it("помеченная ошибка (details.source = person) — да", () => {
    expect(isPersonError(new AppError("CONFLICT", t.iinTaken, { fieldErrors: { iin: [t.iinTaken] }, source: "person" }))).toBe(true);
    expect(isPersonError(identityRequired({ fullName: true, iin: true }))).toBe(true);
  });

  it("ошибки RegisterParty (те же поля fullName/iin, без метки) — нет: у них свой путь в анкете мастера", () => {
    expect(isPersonError(new AppError("VALIDATION", t.fullNameInvalid, { fieldErrors: { fullName: [t.fullNameInvalid] } }))).toBe(false);
    expect(isPersonError(new AppError("CONFLICT", t.iinTaken))).toBe(false);
  });

  it("другая метка, не AppError, не ошибка — нет", () => {
    expect(isPersonError(new AppError("VALIDATION", "x", { source: "party" }))).toBe(false);
    expect(isPersonError(new Error(t.iinTaken))).toBe(false);
    expect(isPersonError({ details: { source: "person" } })).toBe(false);
    expect(isPersonError(null)).toBe(false);
  });
});

describe("identityRequired — отказ «нужны ФИО и ИИН» с ошибками только у недостающих полей", () => {
  it("нет обоих — оба поля", () => {
    const e = identityRequired({ fullName: true, iin: true });
    expect([e.code, e.message, e.details]).toEqual([
      "VALIDATION",
      t.required,
      { reason: "IDENTITY_REQUIRED", source: "person", fieldErrors: { fullName: [t.fullNameRequired], iin: [t.iinRequired] } },
    ]);
  });

  it("нет только ФИО или только ИИН — одно поле", () => {
    expect(identityRequired({ fullName: true, iin: false }).details?.["fieldErrors"]).toEqual({ fullName: [t.fullNameRequired] });
    expect(identityRequired({ fullName: false, iin: true }).details?.["fieldErrors"]).toEqual({ iin: [t.iinRequired] });
  });
});
