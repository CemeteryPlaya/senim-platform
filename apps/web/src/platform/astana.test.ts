import { describe, expect, it } from "vitest";
import { addDays, astanaDate, astanaMonthStart, isPastDay, todayAstana } from "./astana";

describe("astanaDate: календарная дата по Астане", () => {
  it("до полуночи по Астане — тот же день, после — следующий", () => {
    expect(astanaDate(new Date("2026-11-17T18:59:59Z"))).toBe("2026-11-17");
    expect(astanaDate(new Date("2026-11-17T19:00:00Z"))).toBe("2026-11-18");
  });
});

describe("todayAstana и addDays: даты экранов", () => {
  it("isPastDay: вчера прошло, сегодня и завтра — нет; день сменяется в полночь Астаны, а не UTC", () => {
    const day = new Date("2026-11-16T00:00:00Z");
    expect(isPastDay(day, "2026-11-17")).toBe(true);
    expect(isPastDay(day, "2026-11-16")).toBe(false);
    expect(isPastDay(day, "2026-11-15")).toBe(false);
    expect(isPastDay(day, todayAstana(Date.UTC(2026, 10, 16, 18, 59)))).toBe(false);
    expect(isPastDay(day, todayAstana(Date.UTC(2026, 10, 16, 19, 0)))).toBe(true);
  });

  it("сегодня — по Астане, не по UTC", () => {
    expect(todayAstana(Date.UTC(2026, 10, 16, 20, 30))).toBe("2026-11-17");
    expect(todayAstana(Date.UTC(2026, 10, 16, 5, 0))).toBe("2026-11-16");
  });

  it("addDays переходит через границу месяца и года", () => {
    expect(addDays("2026-11-16", 30)).toBe("2026-12-16");
    expect(addDays("2026-12-20", 30)).toBe("2027-01-19");
    expect(addDays("2026-11-16", 0)).toBe("2026-11-16");
  });
});

describe("astanaMonthStart: начало месяца по Астане", () => {
  it("последняя секунда месяца по Астане — ещё прежний месяц, следующая — новый", () => {
    expect(astanaMonthStart(new Date("2026-12-31T18:59:59Z"))).toEqual(new Date("2026-11-30T19:00:00Z"));
    expect(astanaMonthStart(new Date("2026-12-31T19:00:00Z"))).toEqual(new Date("2026-12-31T19:00:00Z"));
  });
});
