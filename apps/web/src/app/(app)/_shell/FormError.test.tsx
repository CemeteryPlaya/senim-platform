import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { html } from "@/kit/test-utils";
import { FormError } from "./FormError";

describe("FormError: общая ошибка формы", () => {
  it("обычный текст — плашка с текстом, без кнопки; у поля — не дублируется", () => {
    const out = html(<FormError error={ru.app.kit.network.failed} />);
    expect(out).toContain('role="alert"');
    expect(out).toContain(ru.app.kit.network.failed);
    expect(out).not.toContain("<button");
    expect(html(<FormError error="Укажите цену" atField />)).toBe("");
    expect(html(<FormError error={null} />)).toBe("");
  });

  it("«Сайт обновился…» — плашка с кнопкой «Обновить» (StaleNotice), даже если у поля что-то стоит", () => {
    for (const out of [html(<FormError error={ru.app.kit.stale.text} />), html(<FormError error={ru.app.kit.stale.text} atField />)]) {
      expect(out).toContain(ru.app.kit.stale.text);
      expect(out).toMatch(new RegExp(`<button [^>]*>(?:<span[^>]*>)?${ru.app.kit.stale.reload}`));
    }
  });
});
