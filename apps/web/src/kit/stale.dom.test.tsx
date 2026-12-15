// @vitest-environment jsdom
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { ConfirmDialog, STALE_RELOAD_KEY, StaleNotice, useStaleRecovery, type StaleDeps } from "./index";
import { html, mount, type Mounted } from "./test-utils";

vi.mock("@/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const t = ru.app.kit.stale;
const stale = () => new UnrecognizedActionError("Server Action was not found on the server");

let mounted: Mounted | null = null;
beforeEach(() => {
  sessionStorage.clear();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const buttonNamed = (root: ParentNode, name: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
  if (!found) throw new Error(`нет кнопки «${name}»`);
  return found;
};

describe("StaleNotice", () => {
  it("текст «Сайт обновился…» и кнопка «Обновить» высотой 48 px, плашка — role=alert", () => {
    const out = html(<StaleNotice />);
    expect(out).toContain('role="alert"');
    expect(out).toContain(t.text);
    expect(out).toMatch(new RegExp(`<button [^>]*class="[^"]*min-h-control[^"]*"[^>]*>(?:<span[^>]*>)?${t.reload}`));
    // Второстепенная кнопка: главное действие экрана остаётся одно.
    expect(out).not.toContain("data-primary-action");
  });
});

describe("ConfirmDialog: устаревшее действие", () => {
  it("перезагрузка уже была только что — в окне StaleNotice с «Обновить», окно открыто", async () => {
    sessionStorage.setItem(STALE_RELOAD_KEY, String(Date.now()));
    const onConfirm = vi.fn(async () => {
      throw stale();
    });
    mounted = mount(<ConfirmDialog device="desktop" open title="Отменить сделку?" description="Деньги вернутся" confirmLabel="Отменить сделку" onConfirm={onConfirm} />);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error("окно не открылось");
    await act(async () => {
      buttonNamed(dialog, "Отменить сделку").click();
      await Promise.resolve();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(dialog.textContent).toContain(t.text);
    expect(buttonNamed(dialog, t.reload)).toBeInstanceOf(HTMLButtonElement);
    expect(dialog.textContent).not.toContain(ru.app.kit.network.failed);
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
  });
});

/** Граница ошибок в миниатюре: что рисует `useStaleRecovery`. */
function Boundary({ error, deps }: { error: unknown; deps: StaleDeps }) {
  const shown = useStaleRecovery(error, deps);
  return <p data-shown={shown}>{shown}</p>;
}

describe("useStaleRecovery: граница ошибок и устаревшее действие", () => {
  const shownOf = (m: Mounted) => m.container.querySelector("p")?.dataset.shown;

  it("устаревшее действие до решения — deciding (на сервере эффекта нет: экран ошибки не мигает)", () => {
    expect(html(<Boundary error={stale()} deps={{}} />)).toContain('data-shown="deciding"');
  });

  it("прочая ошибка — error уже в первой отрисовке (без эффекта: экран сбоя есть в HTML до гидратации)", () => {
    expect(html(<Boundary error={new Error("сбой")} deps={{}} />)).toContain('data-shown="error"');
  });

  it("устаревшее действие — перезагрузка, рисовать нечего", () => {
    const reload = vi.fn();
    mounted = mount(<Boundary error={stale()} deps={{ reload }} />);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(STALE_RELOAD_KEY)).not.toBeNull();
    expect(shownOf(mounted)).toBe("deciding");
  });

  it("перезагрузка была только что — stale (StaleNotice вместо «Повторить»)", () => {
    sessionStorage.setItem(STALE_RELOAD_KEY, String(Date.now()));
    const reload = vi.fn();
    mounted = mount(<Boundary error={stale()} deps={{ reload }} />);
    expect(reload).not.toHaveBeenCalled();
    expect(shownOf(mounted)).toBe("stale");
  });

  it("прочая ошибка — error (свой экран), без перезагрузки", () => {
    const reload = vi.fn();
    mounted = mount(<Boundary error={new Error("сбой")} deps={{ reload }} />);
    expect(reload).not.toHaveBeenCalled();
    expect(shownOf(mounted)).toBe("error");
  });
});
