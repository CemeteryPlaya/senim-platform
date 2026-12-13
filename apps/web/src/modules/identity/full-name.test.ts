import { describe, expect, it } from "vitest";
import { firstName, givenNameOf, operatorNameOf, publicSignatureOf } from "./full-name";

describe("имя для публичной подписи", () => {
  it("«Фамилия Имя Отчество» — имя второе слово; одно слово — оно же; пусто — пустая строка", () => {
    expect(givenNameOf("Сапарова Айгерим Маратовна")).toBe("Айгерим");
    expect(givenNameOf("  Сапарова   Айгерим ")).toBe("Айгерим");
    expect(givenNameOf("Айгерим")).toBe("Айгерим");
    expect(givenNameOf("")).toBe("");
    expect(givenNameOf(null)).toBe("");
  });

  it("слово ЗАГЛАВНЫМИ или строчными — как имя; дефисные части — каждая отдельно", () => {
    expect(givenNameOf("САПАРОВА АЙГЕРИМ")).toBe("Айгерим");
    expect(givenNameOf("сапарова әсел")).toBe("Әсел");
    expect(givenNameOf("Ли АННА-МАРИЯ")).toBe("Анна-Мария");
  });

  it("подпись: NAME — имя, INITIAL — первая буква и точка; без имени — пусто", () => {
    expect(publicSignatureOf("Сапарова Айгерим Маратовна", "NAME")).toBe("Айгерим");
    expect(publicSignatureOf("Сапарова Айгерим Маратовна", "INITIAL")).toBe("А.");
    expect(publicSignatureOf("сапарова әсел", "INITIAL")).toBe("Ә.");
    expect(publicSignatureOf(null, "NAME")).toBe("");
    expect(publicSignatureOf("", "INITIAL")).toBe("");
  });
});

describe("firstName: имя — второе слово, только когда слов три", () => {
  it.each([
    ["Иванов Иван Иванович", "Иван"],
    ["  Нурланова   Айгерим   Ержановна ", "Айгерим"],
    ["ИВАНОВ ИВАН ИВАНОВИЧ", "Иван"],
    ["Иванова Нур-Султан Ержановна", "Нур-Султан"],
    ["Айгерим Сапарова", null],
    ["Иванов Иван", null],
    ["Иванов", null],
    ["Иванов Иван Иванович Оглы", null],
    ["", null],
    [null, null],
  ] as const)("%s -> %s", (full, name) => {
    expect(firstName(full)).toBe(name);
  });
});

describe("operatorNameOf: имя человека для оператора — ФИО, затем имя для обращения", () => {
  it("ФИО главнее; без ФИО — имя для обращения; ни того, ни другого — null", () => {
    expect(operatorNameOf({ fullName: "Сапаров Ерлан", displayName: "Ерлан" })).toBe("Сапаров Ерлан");
    expect(operatorNameOf({ fullName: null, displayName: "Ерлан" })).toBe("Ерлан");
    expect(operatorNameOf({ fullName: "", displayName: "Ерлан" })).toBe("Ерлан");
    expect(operatorNameOf({ fullName: null, displayName: null })).toBeNull();
    expect(operatorNameOf({ fullName: null, displayName: "" })).toBeNull();
  });
});
