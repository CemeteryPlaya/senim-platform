import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { sentence } from "./phrase";

describe("sentence: чужой текст в конце предложения", () => {
  it.each([
    ["Фото нечитаемое", "Фото нечитаемое."],
    ["Фото нечитаемое.", "Фото нечитаемое."],
    ["Где документ?", "Где документ?"],
    ["Загрузите снова!", "Загрузите снова!"],
    ["Не тот файл…", "Не тот файл…"],
  ])("«%s» → «%s»", (text, shown) => {
    expect(sentence(text)).toBe(shown);
  });

  it("причина отказа документов с точкой от оператора — без двойной точки", () => {
    const body = ru.identity.kyc.notifyExecutor.rejectedBody("Фото удостоверения нечитаемое.");
    expect(body).toContain("Фото удостоверения нечитаемое. ");
    expect(body).not.toContain("..");
  });
});
