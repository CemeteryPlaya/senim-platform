import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { CityField, type CityFieldProps } from "./CityField";
import { html } from "./test-utils";

const CITIES = ["Алматы", "Астана", "Шымкент", "Караганда"] as const;
const field = (value: string, extra: Partial<CityFieldProps> = {}) => (
  <CityField label="Город" name="city" suggestions={CITIES} value={value} onChange={() => {}} {...extra} />
);

/** Разметка с сервера; поведение — в city-field.dom.test.tsx. */
describe("CityField: разметка", () => {
  const out = html(field(""));

  it("обычное поле ввода со списком подсказок, который пока закрыт; свой город не запрещён (нет pattern и required)", () => {
    const input = /<input[^>]*>/.exec(out)?.[0] ?? "";
    expect(input).toContain('name="city"');
    expect(input).toContain('role="combobox"');
    expect(input).toContain('aria-autocomplete="list"');
    expect(input).toContain('aria-expanded="false"');
    expect(input).not.toMatch(/ (?:list|pattern|required|aria-controls)=/);
    expect(out).not.toContain("<datalist");
    expect(out).not.toContain('role="listbox"');
  });

  it("атрибуты ввода: заглавные слова, без автоисправления; автозаполнение — свой город, а где он не нужен — выключено", () => {
    expect(out).toContain('autoCapitalize="words"');
    expect(out).toContain('autoCorrect="off"');
    expect(out).toContain('autoComplete="address-level2"');
    expect(html(field("", { autoComplete: "off" }))).toContain('autoComplete="off"');
  });

  it("под пустым полем — первые три города кнопками; под заполненным — нет", () => {
    expect(out).toMatch(/<button[^>]*>.*Алматы.*<\/button>/);
    expect(out).toMatch(/<button[^>]*>.*Шымкент.*<\/button>/);
    expect(out).not.toMatch(/<button[^>]*>.*Караганда.*<\/button>/);
    expect(html(field("Алм"))).not.toMatch(/<button[^>]*>.*Алматы.*<\/button>/);
    expect(html(field("", { quick: 0 }))).not.toMatch(/<button[^>]*>.*Алматы.*<\/button>/);
  });

  it("кнопка со стрелкой в поле открывает весь список городов — и у пустого, и у заполненного поля", () => {
    for (const value of ["", "Астана"]) {
      const arrow = new RegExp(`<button[^>]*aria-label="${ru.app.kit.cityList.open}"[^>]*>`).exec(html(field(value)))?.[0] ?? "";
      expect(arrow).toContain('aria-haspopup="dialog"');
      expect(arrow).toContain('aria-expanded="false"');
    }
  });

  it("ошибка — у поля", () => {
    const withError = html(field("", { error: "Укажите город" }));
    expect(withError).toContain("Укажите город");
    expect(withError).toContain('aria-invalid="true"');
  });
});
