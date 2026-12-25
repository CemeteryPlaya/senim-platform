import { describe, expect, it } from "vitest";
import { formatDate } from "@/features/format/format";
import { addMonths, daysSince, plannedReadyAt, readyOverdue, startLate, warrantyUntil } from "./schedule";

describe("плановая готовность", () => {
  it("даты нет, пока мастер не начал: оплата срок не запускает", () => {
    expect(plannedReadyAt({ durationDays: 30, startedAt: null })).toBeNull();
  });

  it("начал — дата начала плюс срок по оферте", () => {
    expect(plannedReadyAt({ durationDays: 30, startedAt: new Date("2026-12-01T10:00:00Z") })).toEqual(new Date("2026-12-31T10:00:00Z"));
  });
});

describe("сколько дней прошло — по датам Астаны, а не по часам", () => {
  it.each([
    ["тот же день", "2026-12-07T05:00:00Z", "2026-12-07", 0],
    ["оплата в 23:30 по Астане — утром уже один день", "2026-12-07T18:30:00Z", "2026-12-08", 1],
    ["оплата после полуночи по Астане", "2026-12-07T19:30:00Z", "2026-12-08", 0],
    ["через Новый год", "2026-12-30T05:00:00Z", "2027-01-03", 4],
  ])("%s", (_, from, today, days) => {
    expect(daysSince(new Date(from), today)).toBe(days);
  });
});

describe("мастер опаздывает", () => {
  it("с началом — с 4-го дня после оплаты", () => {
    const paidAt = new Date("2026-12-07T18:30:00Z");
    expect([startLate(paidAt, "2026-12-10"), startLate(paidAt, "2026-12-11")]).toEqual([false, true]);
  });

  it("со сдачей — со следующего дня после срока", () => {
    const planned = new Date("2026-12-21T06:00:00Z");
    expect([readyOverdue(planned, "2026-12-21"), readyOverdue(planned, "2026-12-22")]).toEqual([false, true]);
  });
});

describe("плюс месяцы", () => {
  it.each([
    ["обычная дата", "2026-12-02T10:00:00Z", 24, "2 декабря 2028"],
    ["31 августа + 6 — последний день февраля, а не 3 марта", "2026-08-31T07:00:00Z", 6, "28 февраля 2027"],
    ["то же в високосный год", "2027-08-31T07:00:00Z", 6, "29 февраля 2028"],
    ["поздний вечер по Гринвичу — в Астане уже 1 декабря", "2026-11-30T20:00:00Z", 1, "1 января 2027"],
  ])("%s", (_, from, months, expected) => {
    expect(formatDate(addMonths(new Date(from), months))).toBe(expected);
  });
});

describe("гарантия до даты", () => {
  const acceptedAt = new Date("2026-12-02T10:00:00Z");

  it("от даты приёмки на срок по оферте", () => {
    expect(warrantyUntil({ acceptedAt, warrantyMonths: 24 })).toEqual(new Date("2028-12-01T19:00:00Z"));
  });

  it("не принята (в том числе раздел по спору) или срок ноль — даты нет", () => {
    expect(warrantyUntil({ acceptedAt: null, warrantyMonths: 24 })).toBeNull();
    expect(warrantyUntil({ acceptedAt, warrantyMonths: 0 })).toBeNull();
  });
});
