import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { progressReportSchema } from "./schemas";

const v = ru.deal.validation;
const issues = (input: { text?: string; photoIds?: string[] }) => {
  const r = progressReportSchema.safeParse({ dealId: "d1", ...input });
  return r.success ? [] : r.error.issues.map((i) => [i.path.join("."), i.message]);
};

describe("отчёт о ходе работ: текст или хотя бы одно фото", () => {
  it("фото без текста и текст без фото — можно", () => {
    expect(issues({ text: "", photoIds: ["p1"] })).toEqual([]);
    expect(issues({ photoIds: ["p1"] })).toEqual([]);
    expect(issues({ text: "Собрал каркас" })).toEqual([]);
  });

  it("ни текста, ни фото — ошибка у поля текста", () => {
    expect(issues({ text: "   " })).toEqual([["text", v.progressEmpty]]);
  });

  it("написал — не короче двух знаков, даже с фото; длиннее предела — нельзя", () => {
    expect(issues({ text: "а", photoIds: ["p1"] })).toEqual([["text", v.progressText]]);
    expect(issues({ text: "а".repeat(2001) })).toEqual([["text", v.tooLong(2000)]]);
  });
});
