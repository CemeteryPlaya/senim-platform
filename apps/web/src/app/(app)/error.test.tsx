// @vitest-environment jsdom
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { STALE_RELOAD_KEY } from "@/kit";
import { count, html, mount, type Mounted } from "@/kit/test-utils";
import { logger } from "@/platform/logger";
import AppError from "./error";

vi.mock("@/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const t = ru.app.shell;

let mounted: Mounted | null = null;
beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(logger.error).mockClear();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe("error.tsx группы (app)", () => {
  it("прочая ошибка — экран сбоя уже в HTML (отрисовка на сервере, эффекта ещё нет): не пустая страница до гидратации", () => {
    const out = html(<AppError error={new Error("сбой")} retry={() => {}} />);
    expect(out).toContain(t.errorTitle);
    expect(out).toContain(t.errorRetry);
    expect(out).toMatch(new RegExp(`<a [^>]*href="/"[^>]*>${t.errorHome}</a>`));
  });

  it("устаревшее действие до решения (на сервере) — ничего: экран ошибки не мигает перед перезагрузкой", () => {
    expect(html(<AppError error={new UnrecognizedActionError("Server Action was not found on the server")} retry={() => {}} />)).toBe("");
  });

  describe("обычная ошибка — прежний экран", () => {
    const retry = vi.fn();
    const render = () => {
      mounted = mount(<AppError error={new Error("сбой")} retry={retry} />);
      return mounted.container.innerHTML;
    };

    it("один <h1> — заголовок из ru, под ним строка пояснения; ошибка — в журнал", () => {
      const out = render();
      expect(count(out, "<h1")).toBe(1);
      expect(out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe(t.errorTitle);
      expect(out).toContain(t.errorBody);
      expect(logger.error).toHaveBeenCalledWith("app.error-boundary", expect.objectContaining({ error: expect.any(Error) }));
    });

    it("одно главное действие — «Повторить»; ссылка на главную v2 — вторая", () => {
      const out = render();
      expect(count(out, "data-primary-action")).toBe(1);
      expect(out).toMatch(new RegExp(`<button [^>]*data-primary-action[^>]*>(?:<span[^>]*>)?${t.errorRetry}`));
      expect(out).toMatch(new RegExp(`<a [^>]*href="/"[^>]*>${t.errorHome}</a>`));
    });

    it("«Повторить» вызывает retry", () => {
      render();
      const button = mounted?.container.querySelector<HTMLButtonElement>("button[data-primary-action]");
      act(() => button?.click());
      expect(retry).toHaveBeenCalledTimes(1);
    });
  });

  it("устаревшее действие, перезагрузка была только что — «Сайт обновился» с «Обновить» вместо экрана с «Повторить»", () => {
    sessionStorage.setItem(STALE_RELOAD_KEY, String(Date.now()));
    const retry = vi.fn();
    mounted = mount(<AppError error={new UnrecognizedActionError("Server Action was not found on the server")} retry={retry} />);
    const out = mounted.container.innerHTML;
    expect(out).toContain(ru.app.kit.stale.text);
    expect(out).toContain(ru.app.kit.stale.reload);
    expect(out).not.toContain(t.errorRetry);
    expect(out).not.toContain("<h1");
  });
});
