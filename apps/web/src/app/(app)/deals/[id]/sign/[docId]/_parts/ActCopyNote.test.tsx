import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { html } from "@/kit/test-utils";
import { ActCopyNote } from "./ActCopyNote";

const t = ru.app.deal.sign.act;

describe("ActCopyNote: копия акта на почту", () => {
  it("без подтверждённой почты — строка и ссылка «Добавить почту» на экран почты с возвратом в сделку", () => {
    const out = html(<ActCopyNote emailVerified={false} nextHref="/deals/42" />);
    expect(out).toContain(t.copyByEmail);
    expect(out).toContain(t.addEmail);
    expect(out).toContain('href="/email?next=%2Fdeals%2F42"');
  });

  it("почта есть — ничего не показываем: копия уйдёт сама", () => {
    expect(html(<ActCopyNote emailVerified nextHref="/deals/42" />)).toBe("");
  });
});
