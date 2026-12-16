import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { acceptSchema, proposeSchema } from "../requests/[id]/offers/[offerId]/_parts/schema";
import { buyerIdentityOf, hasBuyerIdentity, identityFieldsShown } from "./buyer-identity";

const t = ru.identity.clientIdentity;
const IIN = "880515400337";
const closed = { fullName: false, iin: false };

describe("что знает экран о ФИО и ИИН покупателя", () => {
  it("из проекции — ФИО и факт ИИН, без цифр ИИН", () => {
    expect(buyerIdentityOf({ fullName: "Сапаров Ерлан", iinLast4: "0337" })).toEqual({ fullName: "Сапаров Ерлан", hasIin: true });
    expect(buyerIdentityOf({ fullName: null, iinLast4: null })).toEqual({ fullName: null, hasIin: false });
  });

  it("записаны оба — форма без полей", () => {
    expect(hasBuyerIdentity({ fullName: "Сапаров Ерлан", hasIin: true })).toBe(true);
    expect(hasBuyerIdentity({ fullName: "Сапаров Ерлан", hasIin: false })).toBe(false);
    expect(hasBuyerIdentity({ fullName: null, hasIin: false })).toBe(false);
  });
});

describe("какие поля на форме", () => {
  it("нет ничего — оба; ФИО есть — только ИИН; оба есть — ни одного", () => {
    expect(identityFieldsShown({ fullName: null, hasIin: false }, closed)).toEqual({ fullName: true, iin: true });
    expect(identityFieldsShown({ fullName: "Сапаров Ерлан", hasIin: false }, closed)).toEqual({ fullName: false, iin: true });
    expect(identityFieldsShown({ fullName: "Сапаров Ерлан", hasIin: true }, closed)).toEqual({ fullName: false, iin: false });
  });

  it("ответ сервера с ошибками у полей раскрывает их и в форме без полей; поле ФИО — всегда с полем ИИН", () => {
    const full = { fullName: "Сапаров Ерлан", hasIin: true };
    expect(identityFieldsShown(full, { fullName: true, iin: true })).toEqual({ fullName: true, iin: true });
    expect(identityFieldsShown(full, { fullName: false, iin: true })).toEqual({ fullName: false, iin: true });
    expect(identityFieldsShown({ fullName: null, hasIin: true }, closed)).toEqual({ fullName: true, iin: true });
  });
});

describe("поля ФИО и ИИН в схемах действий — плоские, ошибки у полей", () => {
  const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
    r.error?.issues.map((i) => [i.path.join("."), i.message]) ?? [];

  it("без полей — как раньше", () => {
    expect(acceptSchema.safeParse({ offerId: "o", proposalId: "p" }).success).toBe(true);
    expect(proposeSchema.safeParse({ offerId: "o", amount: "450000" }).success).toBe(true);
  });

  it("ФИО — без крайних пробелов; ИИН — без пробелов между группами", () => {
    expect(acceptSchema.parse({ offerId: "o", proposalId: "p", fullName: "  Сапаров  Ерлан ", iin: "880515 400 337" })).toMatchObject({ fullName: "Сапаров  Ерлан", iin: IIN });
  });

  it("не 12 цифр — у поля iin; пустые — «Укажите ФИО» и «Укажите ИИН» (по одной ошибке на поле)", () => {
    expect(issues(acceptSchema.safeParse({ offerId: "o", proposalId: "p", fullName: "Сапаров Ерлан", iin: "12345" }))).toEqual([["iin", t.iinInvalid]]);
    expect(issues(acceptSchema.safeParse({ offerId: "o", proposalId: "p", fullName: "Сапаров Ерлан", iin: "88051540033x" }))).toEqual([["iin", t.iinInvalid]]);
    expect(issues(acceptSchema.safeParse({ offerId: "o", proposalId: "p", fullName: "  ", iin: "" }))).toEqual([
      ["fullName", t.fullNameRequired],
      ["iin", t.iinRequired],
    ]);
  });

  it("ФИО длиннее 120 — у поля fullName", () => {
    expect(issues(proposeSchema.safeParse({ offerId: "o", amount: "1", fullName: "А".repeat(121), iin: IIN }))).toEqual([["fullName", t.fullNameInvalid]]);
  });

  it("оба или ни одного: только ФИО — ошибка у ИИН; только ИИН — допустим (ФИО уже записано, его берёт обработчик)", () => {
    expect(issues(proposeSchema.safeParse({ offerId: "o", amount: "1", fullName: "Сапаров Ерлан" }))).toEqual([["iin", t.iinRequired]]);
    expect(proposeSchema.safeParse({ offerId: "o", amount: "1", iin: IIN }).success).toBe(true);
  });

  it("лишние поля не принимаются", () => {
    expect(acceptSchema.safeParse({ offerId: "o", proposalId: "p", identity: { fullName: "x", iin: IIN } }).success).toBe(false);
  });
});
