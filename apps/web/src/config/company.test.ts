import { describe, expect, it } from "vitest";
import { brand } from "@/config/brand";
import { company, missingCompanyFields, type Company } from "./company";

const filled: Company = {
  legalName: "ТОО «Пример»",
  bin: "000000000000",
  legalAddress: "г. Алматы",
  phone: "+7 700 000 00 00",
  email: "a@b.kz",
  pdResponsible: { name: "И. И.", phone: "+7 700 000 00 01", email: "pd@b.kz" },
  paymentPartner: { name: "Партнёр", kind: "bank" },
  processors: { signature: "A", sms: "B", hosting: "C" },
  pdAuthority: "орган",
  documentsEdition: "30.11.2026",
};

describe("реквизиты организации", () => {
  it("пока не заполнены: нет ни БИН, ни платёжного партнёра", () => {
    const missing = missingCompanyFields(company);
    expect(missing).toContain("bin");
    expect(missing).toContain("paymentPartner.name");
    expect(missing).toContain("pdResponsible.name");
  });

  it("почта — адрес поддержки из brand и никогда не в списке пустых", () => {
    expect(company.email).toBe(brand.support.email);
    expect(missingCompanyFields(company)).not.toContain("email");
    expect(missingCompanyFields({ ...filled, email: "" })).not.toContain("email");
  });

  it("заполненный объект — пустой список", () => {
    expect(missingCompanyFields(filled)).toEqual([]);
  });

  it("пустая строка считается пустым полем", () => {
    expect(missingCompanyFields({ ...filled, legalName: " " })).toEqual(["legalName"]);
  });
});
