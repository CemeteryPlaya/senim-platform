import { describe, expect, it } from "vitest";
import { operator } from "@/i18n/ru/app/operator";
import { identityRows, type RevealedIdentity } from "./identity-rows";

const t = operator.identityCheck;
const IIN = "910803300217";
const DIRECTOR_IIN = "800215300417";
const BIN = "210140000169";
const NAME = "Сапаров Ерлан";
const account = [
  { label: t.fullName, value: NAME },
  { label: t.iin, value: IIN, numeric: true },
];
const party = (over: Partial<NonNullable<RevealedIdentity["party"]>>): RevealedIdentity => ({
  fullName: NAME,
  iin: IIN,
  party: { legalForm: "IP", binIin: IIN, signerFullName: NAME, signerIin: null, ...over },
});

describe("identityRows: что оператор сверяет с удостоверением", () => {
  it("покупатель, ИП и самозанятый — ФИО и ИИН один раз: реквизиты их повторяют", () => {
    expect(identityRows({ fullName: NAME, iin: IIN, party: null })).toEqual(account);
    expect(identityRows(party({}))).toEqual(account);
    expect(identityRows(party({ legalForm: "SELF_EMPLOYED" }))).toEqual(account);
  });

  it("реквизиты разошлись с аккаунтом — видны обе стороны", () => {
    expect(identityRows(party({ binIin: DIRECTOR_IIN, signerFullName: "Сапаров Ерлан Маратович" }))).toEqual([
      ...account,
      { label: t.partyIin, value: DIRECTOR_IIN, numeric: true },
      { label: t.signer, value: "Сапаров Ерлан Маратович" },
    ]);
  });

  it("мастера добавил оператор, ИИН в аккаунте ещё нет — номер из реквизитов без слова «другой»", () => {
    expect(identityRows({ ...party({}), fullName: null, iin: null })).toEqual([
      { label: t.fullName, value: t.notSet },
      { label: t.iin, value: t.notSet },
      { label: t.partyIinOnly, value: IIN, numeric: true },
      { label: t.signer, value: NAME },
    ]);
  });

  it("ТОО — БИН, директор и его ИИН", () => {
    expect(identityRows(party({ legalForm: "TOO", binIin: BIN, signerFullName: "Тулегенов Бауыржан", signerIin: DIRECTOR_IIN }))).toEqual([
      ...account,
      { label: t.bin, value: BIN, numeric: true },
      { label: t.signer, value: "Тулегенов Бауыржан" },
      { label: t.signerIin, value: DIRECTOR_IIN, numeric: true },
    ]);
  });

  it("ФИО и ИИН ещё не указаны — так и написано", () => {
    expect(identityRows({ fullName: null, iin: null, party: null })).toEqual([
      { label: t.fullName, value: t.notSet },
      { label: t.iin, value: t.notSet },
    ]);
  });
});
