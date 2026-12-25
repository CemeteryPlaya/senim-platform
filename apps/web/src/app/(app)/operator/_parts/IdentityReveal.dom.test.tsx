// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { operator } from "@/i18n/ru/app/operator";
import { mount, type Mounted } from "@/kit/test-utils";

const h = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("./identity-check-actions", () => ({ checkIdentityAction: h.check }));

import { IdentityReveal } from "./IdentityReveal";

const t = operator.identityCheck;
const IIN = "910803300217";

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.clearAllMocks();
});

const button = (c: HTMLElement) => c.querySelector("button") as HTMLButtonElement;
async function press(c: HTMLElement) {
  await act(async () => {
    button(c).click();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("«Показать ИИН полностью»", () => {
  it("до нажатия — 4 цифры и ни одного запроса; после — номер; «Скрыть ИИН» его забывает, новый показ — новый запрос", async () => {
    h.check.mockResolvedValue({ ok: true, data: { fullName: "Сапаров Ерлан", iin: IIN, party: null } });
    mounted = mount(<IdentityReveal userId="u1" last4="0217" />);
    const c = mounted.container;
    expect(c.textContent).toContain(t.masked("0217"));
    expect(h.check).not.toHaveBeenCalled();
    expect(button(c).getAttribute("aria-expanded")).toBe("false");

    await press(c);
    expect(h.check).toHaveBeenCalledWith({ userId: "u1" });
    expect(c.textContent).toContain(IIN);
    expect(c.textContent).toContain(t.logged);
    expect(button(c).textContent).toBe(t.hide);
    expect(button(c).getAttribute("aria-expanded")).toBe("true");

    await press(c);
    expect(c.innerHTML).not.toContain(IIN);
    expect(c.textContent).toContain(t.masked("0217"));
    await press(c);
    expect(h.check).toHaveBeenCalledTimes(2);
  });

  it("мастер отправил анкету заново, страница обновилась — прежний номер исчез; та же подача его не закрывает", async () => {
    h.check.mockResolvedValue({ ok: true, data: { fullName: "Сапаров Ерлан", iin: IIN, party: null } });
    mounted = mount(<IdentityReveal submission="1" userId="u1" last4="0217" />);
    const { container: c, root } = mounted;
    await press(c);
    act(() => root.render(<IdentityReveal submission="1" userId="u1" last4="0217" />));
    expect(c.textContent).toContain(IIN);

    act(() => root.render(<IdentityReveal submission="2" userId="u1" last4="5531" />));

    expect(c.innerHTML).not.toContain(IIN);
    expect(c.textContent).toContain(t.masked("5531"));
    expect(button(c).textContent).toBe(t.show);
  });

  it("отказ — текст ошибки, номера нет", async () => {
    h.check.mockResolvedValue({ ok: false, code: "FORBIDDEN", error: "Нет доступа" });
    mounted = mount(<IdentityReveal userId="u1" last4="0217" />);
    await press(mounted.container);
    expect(mounted.container.textContent).toContain("Нет доступа");
    expect(button(mounted.container).textContent).toBe(t.show);
  });
});
