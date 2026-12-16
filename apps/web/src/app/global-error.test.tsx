// @vitest-environment jsdom
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { STALE_RELOAD_KEY } from "@/kit";
import { count, html, mount, type Mounted } from "@/kit/test-utils";
import GlobalError from "./global-error";

vi.mock("@/kit/fonts", () => ({ fontVariables: "font-vars" }));

const t = ru.app.shell;
const stale = () => new UnrecognizedActionError("Server Action was not found on the server");

let mounted: Mounted | null = null;
beforeEach(() => {
  sessionStorage.clear();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.restoreAllMocks();
});

/**
 * Граница ошибок корня рисует свои `<html>` и `<body>`: в тестовом `<div>` React предупреждает о вложенности. Это
 * предупреждение глушим, а любое другое — проверяем, что его нет.
 */
function mountGlobal(error: unknown, retry: () => void = () => {}): Mounted {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const result = mount(<GlobalError error={error} retry={retry} />);
  const other = errors.mock.calls.filter(([first]) => !(typeof first === "string" && /cannot be a child of|cannot contain a nested/.test(first)));
  expect(other).toEqual([]);
  return result;
}

describe("global-error.tsx: сбой корня", () => {
  it("прочая ошибка — экран сбоя уже в HTML (до гидратации и без JS): заголовок, «Повторить», обычная ссылка на главную", () => {
    const out = html(<GlobalError error={new Error("сбой")} retry={() => {}} />);
    expect(count(out, "<h1")).toBe(1);
    expect(out).toContain(t.errorTitle);
    expect(out).toContain(t.errorBody);
    expect(out).toContain(t.errorRetry);
    expect(out).toMatch(new RegExp(`<a [^>]*href="/"[^>]*>${t.errorHome}</a>`));
  });

  it("устаревшее действие до решения (на сервере) — пустая страница: экран ошибки не мигает перед перезагрузкой", () => {
    const out = html(<GlobalError error={stale()} retry={() => {}} />);
    expect(out).toContain("<main");
    expect(out).not.toContain("<h1");
    expect(out).not.toContain(t.errorHome);
  });

  it("«Повторить» вызывает retry", () => {
    const retry = vi.fn();
    mounted = mountGlobal(new Error("сбой"), retry);
    const button = mounted.container.querySelector<HTMLButtonElement>("button[data-primary-action]");
    act(() => button?.click());
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("устаревшее действие, перезагрузка была только что — «Сайт обновился» с «Обновить» вместо экрана сбоя", () => {
    sessionStorage.setItem(STALE_RELOAD_KEY, String(Date.now()));
    mounted = mountGlobal(stale());
    const out = mounted.container.innerHTML;
    expect(out).toContain(ru.app.kit.stale.text);
    expect(out).toContain(ru.app.kit.stale.reload);
    expect(out).not.toContain(t.errorRetry);
    expect(out).not.toContain("<h1");
  });
});
