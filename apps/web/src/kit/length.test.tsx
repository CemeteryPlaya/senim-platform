// @vitest-environment jsdom
import { act, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { LengthField } from "./LengthField";
import { edit, html, mount, type Mounted } from "./test-utils";
import { lengthNote, parseLengthCm, settledLength } from "./length-logic";

describe("parseLengthCm", () => {
  it.each([
    ["240", 240],
    ["240 см", 240],
    ["240см", 240],
    ["240 cm", 240],
    ["2,4 м", 240],
    ["2.4 м", 240],
    ["2,4м", 240],
    ["2.4 m", 240],
    ["2 м", 200],
    ["2400 мм", 240],
    ["2 400 мм", 240],
    ["2400 mm", 240],
    ["2.4", 240],
    ["2,4", 240],
    ["0,6", 60],
    ["2400", 240],
    ["3600", 360],
    ["3", 300],
    ["9", 900],
    ["10", 10],
    ["3 см", 3],
    ["30 мм", 3],
    ["60,5", 61],
    ["60,5 см", 61],
    ["  240  ", 240],
    ["240 СМ", 240],
    ["2,4 М.", 240],
  ])("«%s» → %d см", (raw, cm) => {
    expect(parseLengthCm(raw)).toBe(cm);
  });

  it.each(["", "   ", "abc", "см", "2 м 40 см", "240 дюймов", "-5", "2,4,5", "1e3"])("«%s» — не длина", (raw) => {
    expect(parseLengthCm(raw)).toBeNull();
  });

  it("границы: сантиметры без единицы не трогаются от 10 до 2000, ниже — метры, выше — миллиметры", () => {
    expect(parseLengthCm("2000")).toBe(2000);
    expect(parseLengthCm("2001")).toBe(200);
    expect(parseLengthCm("19,9")).toBe(1990);
    expect(parseLengthCm("20,5")).toBe(21);
  });
});

describe("lengthNote", () => {
  it("«= N см» только когда набрано не просто целое число сантиметров", () => {
    expect(lengthNote("240")).toBeNull();
    expect(lengthNote("2,4 м")).toBe(240);
    expect(lengthNote("240 см")).toBe(240);
    expect(lengthNote("3")).toBe(300);
    expect(lengthNote("abc")).toBeNull();
    expect(lengthNote("")).toBeNull();
  });
});

describe("settledLength: текст поля после ухода", () => {
  it.each([
    ["3", "300"],
    ["2,4 м", "240"],
    ["2400 мм", "240"],
    ["240 см", "240"],
    ["60,5", "61"],
    ["240", "240"],
  ])("«%s» → «%s» — сантиметры", (raw, settled) => {
    expect(settledLength(raw)).toBe(settled);
  });

  it.each(["3 см", "30 мм", "0,05", "25 м"])("«%s» остаётся: одно число прочлось бы как другая длина", (raw) => {
    expect(settledLength(raw)).toBe(raw);
  });

  it.each(["", "abc", "2 м 40 см"])("«%s» остаётся: это не длина", (raw) => {
    expect(settledLength(raw)).toBe(raw);
  });
});

describe("LengthField", () => {
  const field = (value: string) => <LengthField label="Ширина" name="widthCm" value={value} onChange={() => {}} />;

  let mounted: Mounted | null = null;
  afterEach(() => {
    mounted?.unmount();
    mounted = null;
  });

  it.each([
    ["3", "300", "300"],
    ["3 см", "3 см", "3"],
  ])("набрали «%s» и ушли с поля — в поле «%s», в форму уходит %s", (raw, shown, sent) => {
    function Held() {
      const [value, setValue] = useState("");
      return <LengthField label="Ширина" name="widthCm" value={value} onChange={setValue} />;
    }
    mounted = mount(<Held />);
    const input = mounted.container.querySelector<HTMLInputElement>('[data-field="widthCm"]') as HTMLInputElement;
    const hidden = mounted.container.querySelector<HTMLInputElement>('input[name="widthCm"]') as HTMLInputElement;
    act(() => input.focus());
    edit(input, raw);
    expect(hidden.value).toBe(sent);
    act(() => input.blur());
    expect(input.value).toBe(shown);
    expect(hidden.value).toBe(sent);
  });

  it("в форму уходят целые сантиметры; «см» в поле; клавиатура с запятой; имя — у скрытого поля", () => {
    const out = html(field("2,4 м"));
    expect(out).toMatch(/<input[^>]*type="hidden"[^>]*name="widthCm"[^>]*value="240"/);
    expect(out).toContain('inputMode="decimal"');
    expect(out).toContain('data-field="widthCm"');
    expect(out).toMatch(/<span aria-hidden="true"[^>]*>см<\/span>/);
    expect(out).toContain("= 240 см");
  });

  it("не длина — в форму как есть (схема скажет у поля), пояснения нет", () => {
    const out = html(field("abc"));
    expect(out).toMatch(/type="hidden"[^>]*name="widthCm"[^>]*value="abc"/);
    expect(out).not.toContain("= ");
  });
});
