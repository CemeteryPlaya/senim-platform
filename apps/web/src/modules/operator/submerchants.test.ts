import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { PartyDetails } from "@/modules/identity";
import { testBin, testIin } from "@/seed/kz-id";
import { readXlsx } from "../../../test/xlsx";
import { missingOf, registryCells, SUBMERCHANT_COLUMNS, SUBMERCHANT_SHEET, submerchantsXlsx, toRow, type SubmerchantRow } from "./submerchants";

const BIN = testBin("2101", 71);
const DIRECTOR = testIin("800215", 3, 72);
const OWNER = testIin("870304", 3, 73);
const IBAN = "KZ86125KZT5004100100";
const TEMPLATE = path.resolve(__dirname, "../../../../../docs/paylink-requirements/Реестр_субмерчантов_PayLink.xlsx");

const too: PartyDetails = {
  userId: "u-too",
  fullName: "Тулегенов Бауыржан",
  iin: DIRECTOR,
  legalForm: "TOO",
  legalName: "ТОО «Ағаш»",
  binIin: BIN,
  signerFullName: "Тулегенов Бауыржан Ержанович",
  signerIin: DIRECTOR,
  payoutIban: IBAN,
  phone: "+77011234567",
  email: "agash@example.kz",
};
const ip: PartyDetails = { ...too, userId: "u-ip", legalForm: "IP", legalName: "ИП «Дала»", binIin: OWNER, signerFullName: "Сапаров Ерлан", signerIin: null };

describe("реестр субмерчантов: строка из реквизитов identity", () => {
  it("ТОО: форма «ТОО», БИН, директор — подписант стороны с его ИИН", () => {
    expect(toRow(too)).toEqual({
      legalName: "ТОО «Ағаш»",
      legalForm: "ТОО",
      binIin: BIN,
      directorName: "Тулегенов Бауыржан Ержанович",
      directorIin: DIRECTOR,
      phone: "+77011234567",
      email: "agash@example.kz",
      iban: IBAN,
    });
  });

  it("ИП и самозанятый: форма «ИП», ИИН директора — ИИН владельца (bin_iin)", () => {
    expect(toRow(ip)).toMatchObject({ legalForm: "ИП", binIin: OWNER, directorName: "Сапаров Ерлан", directorIin: OWNER });
    expect(toRow({ ...ip, legalForm: "SELF_EMPLOYED", legalName: "Сапаров Ерлан" })).toMatchObject({ legalForm: "ИП", binIin: OWNER, directorIin: OWNER });
  });

  it("нет IBAN, телефона и e-mail — пустые значения, не выдуманные", () => {
    expect(toRow({ ...too, payoutIban: null, email: null, phone: null })).toMatchObject({ iban: null, email: null, phone: null });
  });
});

describe("реестр субмерчантов: ячейки строки", () => {
  const row = toRow(too);

  it("13 значений по порядку столбцов шаблона; № с 1; ОКЭД, банк, БИК пустые; лицензируемая категория — «Нет»", () => {
    expect(registryCells(row, 1)).toEqual([
      "1",
      "ТОО «Ағаш»",
      "ТОО",
      BIN,
      "",
      "Нет",
      "Тулегенов Бауыржан Ержанович",
      DIRECTOR,
      "+7 701 123 45 67",
      "agash@example.kz",
      IBAN,
      "",
      "",
    ]);
    expect(registryCells(row, 12)[0]).toBe("12");
  });

  it("казахстанский телефон — как в образце шаблона, нестандартный — как хранится", () => {
    expect(registryCells({ ...row, phone: "+77011234567" }, 1)[8]).toBe("+7 701 123 45 67");
    expect(registryCells({ ...row, phone: "+4915112345678" }, 1)[8]).toBe("+4915112345678");
  });

  it("нет IBAN и e-mail — ячейки пустые", () => {
    const cells = registryCells({ ...row, iban: null, email: null, phone: null, binIin: null, directorName: null, directorIin: null }, 1);
    expect([cells[3], cells[6], cells[7], cells[8], cells[9], cells[10]]).toEqual(["", "", "", "", "", ""]);
  });
});

describe("реестр субмерчантов: чего не хватает (экран без раскрытия)", () => {
  it("нет счёта для выплат — iban; почта не подтверждена — email", () => {
    expect(missingOf({ payoutIbanLast4: null, emailVerifiedAt: null })).toEqual(["iban", "email"]);
    expect(missingOf({ payoutIbanLast4: "", emailVerifiedAt: new Date() })).toEqual(["iban"]);
    expect(missingOf({ payoutIbanLast4: "0100", emailVerifiedAt: null })).toEqual(["email"]);
    expect(missingOf({ payoutIbanLast4: "0100", emailVerifiedAt: new Date() })).toEqual([]);
  });
});

describe("реестр субмерчантов: файл xlsx", () => {
  it("заголовки — 13 столбцов дословно, четвёртый с 12 пробелами; лист «Субмерчанты » с пробелом в конце", () => {
    expect(SUBMERCHANT_COLUMNS).toHaveLength(13);
    expect(SUBMERCHANT_COLUMNS[3]).toBe(`БИН ТОО${" ".repeat(12)}ИИН ИП`);
    expect(SUBMERCHANT_SHEET).toBe("Субмерчанты ");
  });

  it("заголовки совпадают с шаблоном партнёра в репозитории", () => {
    const template = readXlsx(new Uint8Array(readFileSync(TEMPLATE)));
    expect(template.sheets).toContain(SUBMERCHANT_SHEET);
    expect(template.rows(SUBMERCHANT_SHEET)[0]).toEqual([...SUBMERCHANT_COLUMNS]);
  });

  it("один лист «Субмерчанты », строка 1 — заголовки, дальше строки по порядку с № от 1", async () => {
    const rows: SubmerchantRow[] = [toRow(too), toRow(ip)];
    const book = readXlsx(new Uint8Array(await submerchantsXlsx(rows)));
    expect(book.sheets).toEqual([SUBMERCHANT_SHEET]);
    const sheet = book.rows(SUBMERCHANT_SHEET);
    expect(sheet[0]).toEqual([...SUBMERCHANT_COLUMNS]);
    // Пустые ячейки файл не хранит: строка дополняется до 13 столбцов.
    const full = (cells: string[]) => [...cells, ...Array<string>(13 - cells.length).fill("")];
    expect(full(sheet[1])).toEqual(registryCells(rows[0], 1));
    expect(full(sheet[2])).toEqual(registryCells(rows[1], 2));
    expect(sheet).toHaveLength(3);
  });

  it("значение вида формулы из имени мастера — строковая ячейка, без элемента <f>", async () => {
    const evil = toRow({ ...too, legalName: '=HYPERLINK("x")' });
    const book = readXlsx(new Uint8Array(await submerchantsXlsx([evil])));
    expect(book.rows(SUBMERCHANT_SHEET)[1][1]).toBe('=HYPERLINK("x")');
    const xml = book.sheetXml(SUBMERCHANT_SHEET);
    expect(xml).not.toMatch(/<f[\s>]/);
    expect(xml).toMatch(/<c r="B2" t="(s|inlineStr)"/);
  });
});
