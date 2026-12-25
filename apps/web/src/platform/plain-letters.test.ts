import { describe, expect, it } from "vitest";
import { KAZAKH_LETTERS, PLAIN_LETTERS, plainLetters } from "./plain-letters";

describe("plainLetters: казахская и русская раскладка — одно написание", () => {
  it("у каждой буквы таблицы есть своя замена", () => {
    expect(PLAIN_LETTERS).toHaveLength(KAZAKH_LETTERS.length);
  });

  it.each([
    ["Нұрлан", "нурлан"],
    ["ӘСЕЛ ҚҰРМАНОВА", "асел курманова"],
    ["Семёнов", "семенов"],
    ["Іңкәр Һәкім Ғалым Өтеген Үміт", "инкар хаким галым отеген умит"],
    ["ИП «Дала» №5", "ип «дала» №5"],
  ])("«%s» → «%s»", (text, plain) => {
    expect(plainLetters(text)).toBe(plain);
  });
});
