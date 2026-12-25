import { describe, expect, it } from "vitest";
import { clampDay, formatDay, formatDayFull, formatMonth, monthGrid, monthOf, moveDay, parseDay, shiftMonth, type CalendarKey } from "./calendar";

/** Числа месяца по неделям, пустая клетка — 0: так сетку видно глазами. */
const numbers = (year: number, month: number) => monthGrid({ year, month }).map((week) => week.map((day) => (day ? Number(day.slice(8)) : 0)));

describe("parseDay: только настоящая дата в виде YYYY-MM-DD", () => {
  it.each(["2027-01-15", "2028-02-29", "2026-12-31"])("%s — дата", (value) => expect(parseDay(value)).toBe(value));

  it.each(["", "2027-2-3", "2027-02-30", "2027-02-29", "2027-13-01", "2027-00-10", "2027-01-00", "15.01.2027", "2027-01-15T10:00", " 2027-01-15"])(
    "«%s» — нет",
    (value) => expect(parseDay(value)).toBeNull(),
  );
});

describe("monthGrid: шесть недель с понедельника, чужих дней нет", () => {
  it.each([
    [2026, 12],
    [2027, 2],
    [2027, 8],
    [2028, 2],
  ])("%i-%i — всегда 6 × 7: высота окна не прыгает", (year, month) => {
    const grid = monthGrid({ year, month });
    expect(grid).toHaveLength(6);
    for (const week of grid) expect(week).toHaveLength(7);
  });

  it("февраль 2027 начинается в понедельник: четыре полные недели, две пустые", () => {
    expect(numbers(2027, 2)).toEqual([
      [1, 2, 3, 4, 5, 6, 7],
      [8, 9, 10, 11, 12, 13, 14],
      [15, 16, 17, 18, 19, 20, 21],
      [22, 23, 24, 25, 26, 27, 28],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
    ]);
  });

  it("август 2027 начинается в воскресенье и занимает все шесть недель", () => {
    const august = numbers(2027, 8);
    expect(august[0]).toEqual([0, 0, 0, 0, 0, 0, 1]);
    expect(august[5]).toEqual([30, 31, 0, 0, 0, 0, 0]);
  });

  it("високосный февраль 2028 — до 29-го, даты полные", () => {
    const days = monthGrid({ year: 2028, month: 2 }).flat().filter(Boolean);
    expect(days).toHaveLength(29);
    expect(days[0]).toBe("2028-02-01");
    expect(days.at(-1)).toBe("2028-02-29");
  });
});

describe("месяц", () => {
  it("monthOf и shiftMonth: через границу года в обе стороны", () => {
    expect(monthOf("2026-12-23")).toEqual({ year: 2026, month: 12 });
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2027, month: 1 }, -1)).toEqual({ year: 2026, month: 12 });
    expect(shiftMonth({ year: 2027, month: 1 }, -13)).toEqual({ year: 2025, month: 12 });
  });
});

describe("moveDay: клавиши", () => {
  // 2027-01-15 — пятница.
  const cases: [string, CalendarKey, boolean, string][] = [
    ["2027-01-15", "ArrowLeft", false, "2027-01-14"],
    ["2027-01-15", "ArrowRight", false, "2027-01-16"],
    ["2027-01-15", "ArrowUp", false, "2027-01-08"],
    ["2027-01-15", "ArrowDown", false, "2027-01-22"],
    ["2027-01-01", "ArrowLeft", false, "2026-12-31"],
    ["2027-01-31", "ArrowRight", false, "2027-02-01"],
    ["2027-01-15", "Home", false, "2027-01-11"],
    ["2027-01-15", "End", false, "2027-01-17"],
    ["2027-01-11", "Home", false, "2027-01-11"],
    ["2027-01-17", "End", false, "2027-01-17"],
    ["2027-01-31", "PageDown", false, "2027-02-28"],
    ["2028-01-31", "PageDown", false, "2028-02-29"],
    ["2027-01-15", "PageUp", false, "2026-12-15"],
    ["2027-12-15", "PageDown", false, "2028-01-15"],
    ["2027-01-15", "PageUp", true, "2026-01-15"],
    ["2028-02-29", "PageDown", true, "2029-02-28"],
  ];
  it.each(cases)("%s, %s (shift: %s) → %s", (day, key, shift, expected) => expect(moveDay(day, key, shift)).toBe(expected));

  it("упирается в границы, а не перескакивает их", () => {
    expect(moveDay("2027-01-12", "ArrowUp", false, "2027-01-10")).toBe("2027-01-10");
    expect(moveDay("2027-01-12", "PageUp", true, "2027-01-10")).toBe("2027-01-10");
    expect(moveDay("2027-01-12", "ArrowDown", false, undefined, "2027-01-15")).toBe("2027-01-15");
    expect(moveDay("2027-01-12", "PageDown", false, "2027-01-10", "2027-01-15")).toBe("2027-01-15");
  });

  it("clampDay: без границ и с пустыми границами — как есть", () => {
    expect(clampDay("2027-01-12")).toBe("2027-01-12");
    expect(clampDay("2027-01-12", "", "")).toBe("2027-01-12");
    expect(clampDay("2026-01-12", "2027-01-10")).toBe("2027-01-10");
    expect(clampDay("2028-01-12", undefined, "2027-01-10")).toBe("2027-01-10");
  });
});

describe("русские подписи", () => {
  it("дата, дата с днём недели, месяц", () => {
    expect(formatDay("2027-01-15")).toBe("15 января 2027");
    expect(formatDay("2027-05-01")).toBe("1 мая 2027");
    expect(formatDayFull("2027-01-15")).toBe("15 января 2027, пятница");
    expect(formatDayFull("2027-08-01")).toBe("1 августа 2027, воскресенье");
    expect(formatMonth({ year: 2027, month: 1 })).toBe("Январь 2027");
  });
});
