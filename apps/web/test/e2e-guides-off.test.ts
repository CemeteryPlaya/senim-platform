import { describe, expect, it } from "vitest";
import { guidesOff, userPhone } from "../e2e-v2/support";

// Засеянные и новые люди e2e входят без оверлеев подсказок (спека 2026-12-15, R10): отметка пишется по User.phone.
describe("e2e: номер к виду User.phone", () => {
  it.each([
    ["+7 777 123 45 67", "+77771234567"],
    ["7771234567", "+77771234567"],
    ["+77000000101", "+77000000101"],
    ["87771234567", "+77771234567"],
    ["8 (777) 123-45-67", "+77771234567"],
  ])("«%s» → %s", (input, expected) => {
    expect(userPhone(input)).toBe(expected);
  });

  it.each(["", "12345", "+1 202 555 0100 1", "+7 777 123 45 6"])("«%s» — ошибка", (input) => {
    expect(() => userPhone(input)).toThrow();
  });
});

describe("e2e: guidesOff без базы e2e", () => {
  it("без E2E_DATABASE_URL ничего не делает (vps-smoke на стенде)", async () => {
    const prev = process.env.E2E_DATABASE_URL;
    delete process.env.E2E_DATABASE_URL;
    try {
      await expect(guidesOff("+7 777 123 45 67")).resolves.toBeUndefined();
    } finally {
      if (prev !== undefined) process.env.E2E_DATABASE_URL = prev;
    }
  });

  it("чужая база — отказ до первого запроса", async () => {
    const prev = process.env.E2E_DATABASE_URL;
    process.env.E2E_DATABASE_URL = "postgresql://postgres:postgres@localhost:5442/senim";
    try {
      await expect(guidesOff("+7 777 123 45 67")).rejects.toThrow(/senim_v2web_/);
    } finally {
      if (prev === undefined) delete process.env.E2E_DATABASE_URL;
      else process.env.E2E_DATABASE_URL = prev;
    }
  });
});
