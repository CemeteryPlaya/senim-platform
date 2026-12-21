import { describe, expect, it } from "vitest";
import { labelOverflows } from "./HowItWorksButton";

/** Крупный шрифт в строке заголовка телефона (спека 2026-12-15, §4.4): подпись не помещается — только иконка. */
describe("labelOverflows", () => {
  const base = { labelHeight: 20, labelLine: 21, buttonTop: 10, title: { top: 0, line: 37 } };
  it("подпись в одну строку и кнопка у первой строки заголовка — подпись видна", () => {
    expect(labelOverflows(base)).toBe(false);
    expect(labelOverflows({ ...base, title: null })).toBe(false);
  });
  it("подпись перенеслась на вторую строку — только иконка", () => {
    expect(labelOverflows({ ...base, labelHeight: 42 })).toBe(true);
  });
  it("кнопка ушла под первую строку заголовка — только иконка", () => {
    expect(labelOverflows({ ...base, buttonTop: 37 })).toBe(true);
    expect(labelOverflows({ ...base, buttonTop: 60 })).toBe(true);
  });
  it("замер не удался (NaN, нулевая строка) — подпись остаётся", () => {
    expect(labelOverflows({ ...base, labelLine: Number.NaN, labelHeight: 99 })).toBe(false);
    expect(labelOverflows({ ...base, title: { top: 0, line: Number.NaN }, buttonTop: 99 })).toBe(false);
  });
});
