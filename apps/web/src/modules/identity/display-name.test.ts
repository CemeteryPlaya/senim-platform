import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { DISPLAY_NAME_MAX, displayNameField, nameOf } from "./display-name";
import { needsName } from "./introduction";

const t = ru.app.onboarding.welcome;

/** Итог разбора имени: имя после нормализации или тексты ошибок. */
function parse(raw: string): { name: string } | { errors: string[] } {
  const res = displayNameField.safeParse(raw);
  return res.success ? { name: res.data } : { errors: res.error.issues.map((i) => i.message) };
}

describe("displayNameField: то же правило, что displayName в Go (kzid.go)", () => {
  it("пробелы по краям убираются, внутри схлопываются; табуляция и перевод строки — пробел", () => {
    expect(parse("Асель")).toEqual({ name: "Асель" });
    expect(parse("  Асель \t Нурланова\n")).toEqual({ name: "Асель Нурланова" });
  });

  it("пусто и одни пробелы — «Напишите имя», одним текстом", () => {
    expect(parse("")).toEqual({ errors: [t.nameRequired] });
    expect(parse(" \t\n ")).toEqual({ errors: [t.nameRequired] });
  });

  it("граница 60/61 в кодовых единицах UTF-16 — та же строка с эмодзи, что в Go (эмодзи = 2 единицы)", () => {
    expect(DISPLAY_NAME_MAX).toBe(60);
    const at60 = `${"a".repeat(58)}😀`;
    expect(at60).toHaveLength(60);
    expect(parse(at60)).toEqual({ name: at60 });
    expect(parse(`${"a".repeat(59)}😀`)).toEqual({ errors: [t.nameInvalid] });
    expect(parse("a".repeat(60))).toEqual({ name: "a".repeat(60) });
    expect(parse("a".repeat(61))).toEqual({ errors: [t.nameInvalid] });
    // Пробелы по краям в длину не входят.
    expect(parse(`  ${at60}  `)).toEqual({ name: at60 });
  });

  it.each([
    ["без букв", "42"],
    ["знаки без букв", "!!! ---"],
    ["одни эмодзи", "😀😀"],
    ["управляющий ESC", "Ас\u001bель"],
    ["NUL", "Ас\u0000ель"],
    ["DEL", "Ас\u007fель"],
    ["NEL (не пробел в JS)", "Асель\u0085"],
    ["нулевой ширины (Cf)", "Ас​ель"],
    ["смена направления (Cf)", "‮лесА"],
    ["встраивание направления (Cf)", "Ас‪ель"],
    ["изоляция направления (Cf)", "Ас⁩ель"],
    ["склейка эмодзи ZWJ (Cf)", "Ас‍ель"],
  ])("%s — «Имя — от 1 до 60 символов, с буквами»", (_name, raw) => {
    expect(parse(raw)).toEqual({ errors: [t.nameInvalid] });
  });

  it("цифры и знаки рядом с буквами допустимы (не юридическое ФИО)", () => {
    expect(parse("Ерлан 2")).toEqual({ name: "Ерлан 2" });
    expect(parse("Анна-Мария")).toEqual({ name: "Анна-Мария" });
  });
});

describe("nameOf: как обращаться к человеку", () => {
  it("имя, которое человек указал сам, — первым", () => {
    expect(nameOf({ displayName: "Ерлан", fullName: "Сапаров Ержан Ержанович" })).toBe("Ерлан");
  });

  it("имени нет — имя из ФИО (второе слово при ровно трёх словах)", () => {
    expect(nameOf({ displayName: null, fullName: "Сапаров Ерлан Ержанович" })).toBe("Ерлан");
    expect(nameOf({ displayName: null, fullName: "САПАРОВ ЕРЛАН ЕРЖАНОВИЧ" })).toBe("Ерлан");
  });

  it("ни имени, ни ФИО из трёх слов — null", () => {
    expect(nameOf({ displayName: null, fullName: "Сапаров Ерлан" })).toBeNull();
    expect(nameOf({ displayName: null, fullName: null })).toBeNull();
    expect(nameOf({ displayName: "", fullName: null })).toBeNull();
  });
});

describe("needsName: шаг «Как к вам обращаться?»", () => {
  it("заказчику и мастеру без имени и без ФИО — нужен", () => {
    expect(needsName({ role: "CLIENT", displayName: null, fullName: null })).toBe(true);
    expect(needsName({ role: "EXECUTOR", displayName: null, fullName: null })).toBe(true);
  });

  it("есть имя или ФИО (прежний человек) — не нужен", () => {
    expect(needsName({ role: "CLIENT", displayName: "Ерлан", fullName: null })).toBe(false);
    expect(needsName({ role: "CLIENT", displayName: null, fullName: "Сапаров Ерлан" })).toBe(false);
  });

  it.each(["OPERATOR", "MEASURER", "ADMIN"] as const)("сотруднику (%s) — не нужен", (role) => {
    expect(needsName({ role, displayName: null, fullName: null })).toBe(false);
  });
});
