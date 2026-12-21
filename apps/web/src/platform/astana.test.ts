import { describe, expect, it } from "vitest";
import { astanaDate, astanaMonthStart } from "./astana";

describe("astanaDate: календарная дата по Астане", () => {
  it("до полуночи по Астане — тот же день, после — следующий", () => {
    expect(astanaDate(new Date("2026-11-17T18:59:59Z"))).toBe("2026-11-17");
    expect(astanaDate(new Date("2026-11-17T19:00:00Z"))).toBe("2026-11-18");
  });
});

describe("astanaMonthStart: начало месяца по Астане", () => {
  it("последняя секунда месяца по Астане — ещё прежний месяц, следующая — новый", () => {
    expect(astanaMonthStart(new Date("2026-12-31T18:59:59Z"))).toEqual(new Date("2026-11-30T19:00:00Z"));
    expect(astanaMonthStart(new Date("2026-12-31T19:00:00Z"))).toEqual(new Date("2026-12-31T19:00:00Z"));
  });
});
