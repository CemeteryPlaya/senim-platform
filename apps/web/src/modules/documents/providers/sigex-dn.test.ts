import { describe, expect, it } from "vitest";
import { iinOf, subjectName } from "./sigex-dn";

const rdn = (oid: string, value: string) => [{ oid, value }];

describe("subjectName", () => {
  it("prefers CN and drops iin", () => {
    const name = subjectName([rdn("2.5.4.3", "ИВАНОВ ИВАН"), rdn("2.5.4.5", "IIN900101300123"), rdn("2.5.4.6", "KZ")]);
    expect(name).toBe("ИВАНОВ ИВАН");
    expect(name).not.toMatch(/\d{12}/);
  });

  it("falls back to G and SN", () => {
    const name = subjectName([rdn("2.5.4.4", "ИВАНОВ"), rdn("2.5.4.42", "ИВАН ИВАНОВИЧ"), rdn("2.5.4.5", "IIN900101300123")]);
    expect(name).toBe("ИВАНОВ ИВАН ИВАНОВИЧ");
  });

  it("never returns digits run", () => {
    const name = subjectName([rdn("2.5.4.3", "ИВАНОВ ИВАН 900101300123")]);
    expect(name).not.toMatch(/\d{12}/);
    expect(name).toBe("ИВАНОВ ИВАН");
  });

  it("cuts runs of 12 or more digits", () => {
    const name = subjectName([rdn("2.5.4.3", "ИВАНОВ ИВАН 9001013001234")]);
    expect(name).not.toMatch(/\d{12}/);
    expect(name).toBe("ИВАНОВ ИВАН");
  });
});

describe("iinOf", () => {
  it("extracts iin from SIGEX userId", () => {
    expect(iinOf("IIN900101300123")).toBe("900101300123");
  });
  it("rejects anything else", () => {
    expect(iinOf("900101300123")).toBeUndefined();
    expect(iinOf("IIN12")).toBeUndefined();
    expect(iinOf("")).toBeUndefined();
  });
});
