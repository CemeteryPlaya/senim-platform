import { describe, expect, it } from "vitest";
import { assertNoPlaceholders, findPlaceholders } from "./placeholders";

describe("findPlaceholders", () => {
  it.each([
    "ТОО [наименование]",
    "Шаблон требует юридической проверки",
    "Черновик, требует юридической проверки",
    "Рабочая редакция документа",
    "Договор (рабочей редакции)",
    "Проект договора",
    "Проекта оферты",
    "Черновик согласия",
    "Черновиком политики",
    "Проект акта",
    "Политика (проект)",
    "ПРОЕКТ",
    "Черновик",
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
    "дизайн-проект",
    "Опишите проект кухни",
    "Проект кухни",
    "Сохранить как черновик",
    "Черновик заявки сохранён",
    "Проект актуален",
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

  it("allow: точная строка — статус «Черновик» это состояние, а не пометка", () => {
    expect(() => assertNoPlaceholders(["Черновик"])).toThrow();
    expect(() => assertNoPlaceholders(["Черновик"], ["Черновик"])).not.toThrow();
    expect(() => assertNoPlaceholders(["Черновик договора"], ["Черновик"])).toThrow();
  });

  it("allow: регулярка разрешает фрагмент, а не копию строки", () => {
    expect(() => assertNoPlaceholders(["Тестовый стенд"], [/^Тестовый стенд$/])).not.toThrow();
    expect(() => assertNoPlaceholders(["Тестовый стенд закрыт"], [/^Тестовый стенд$/])).toThrow();
  });
});
