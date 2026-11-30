import { describe, expect, it } from "vitest";
import { assertNoPlaceholders, findPlaceholders } from "./placeholders";

describe("findPlaceholders", () => {
  it.each([
    "ТОО [наименование]",
    "Шаблон требует юридической проверки",
    "Черновик, требует юридической проверки",
    "Рабочая редакция документа",
    "Проект договора",
    "демо-режим",
    "тестовый номер",
    "Lorem ipsum",
    "null",
    "Телефон: undefined",
  ])("находит заглушку в «%s»", (text) => {
    expect(findPlaceholders(text).length).toBeGreaterThan(0);
  });

  it.each([
    "Цена 200 000 ₸",
    "Деньги в банке под защитой",
    "Протест не принят",
    "Проектирование кухни",
    "Контекст и нулевой остаток",
    "ИИН: ****1234",
  ])("обычный текст «%s» чист", (text) => {
    expect(findPlaceholders(text)).toEqual([]);
  });
});

describe("assertNoPlaceholders", () => {
  it("бросает с перечнем плохих текстов", () => {
    expect(() => assertNoPlaceholders(["Хорошо", "ТОО [название]", "null"])).toThrow(/\[название\][\s\S]*null/);
  });

  it("не бросает на чистых текстах", () => {
    expect(() => assertNoPlaceholders(["Цена", "Оферта"])).not.toThrow();
  });

  it("allow пропускает точные строки: статус «Черновик» — состояние, а не пометка", () => {
    expect(() => assertNoPlaceholders(["Черновик"])).toThrow();
    expect(() => assertNoPlaceholders(["Черновик"], new Set(["Черновик"]))).not.toThrow();
    expect(() => assertNoPlaceholders(["Черновик договора"], new Set(["Черновик"]))).toThrow();
  });
});
