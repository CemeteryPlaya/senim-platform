import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { isStaleText } from "./network";
import { handleActionError, isStaleAction, recoverStaleAction, STALE_RELOAD_KEY, type StaleDeps } from "./stale-action";

/** Хранилище в памяти, часы и перезагрузка, которая записывает, что лежало в хранилище в момент вызова. */
function fake(start = 1_000_000) {
  const data = new Map<string, string>();
  const clock = { now: start };
  const seenAtReload: (string | null)[] = [];
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
  const reload = vi.fn(() => {
    seenAtReload.push(data.get(STALE_RELOAD_KEY) ?? null);
  });
  const deps: Required<StaleDeps> = { storage, reload, now: () => clock.now };
  return { deps, clock, reload, seenAtReload, data };
}

const stale = () => new UnrecognizedActionError("Server Action was not found on the server");

describe("recoverStaleAction: устаревшее действие — одна перезагрузка за 30 с", () => {
  it("перезагружает один раз; метка времени пишется до reload", () => {
    const f = fake();
    expect(recoverStaleAction(stale(), f.deps)).toBe(true);
    expect(f.reload).toHaveBeenCalledTimes(1);
    expect(f.seenAtReload).toEqual([String(f.clock.now)]);
  });

  it("повтор в течение 30 с — без перезагрузки, handleActionError отдаёт «Сайт обновился»", () => {
    const f = fake();
    expect(recoverStaleAction(stale(), f.deps)).toBe(true);
    f.clock.now += 30_000;
    expect(recoverStaleAction(stale(), f.deps)).toBe(false);
    expect(handleActionError(stale(), { deps: f.deps })).toEqual({ text: ru.app.kit.stale.text, stale: true });
    expect(f.reload).toHaveBeenCalledTimes(1);
  });

  it("через 31 с — снова перезагрузка", () => {
    const f = fake();
    expect(handleActionError(stale(), { deps: f.deps })).toBeNull();
    f.clock.now += 31_000;
    expect(handleActionError(stale(), { deps: f.deps })).toBeNull();
    expect(f.reload).toHaveBeenCalledTimes(2);
    expect(f.data.get(STALE_RELOAD_KEY)).toBe(String(f.clock.now));
  });

  it("sessionStorage бросает исключение — без перезагрузки (не будет цикла), { stale: true }", () => {
    const reload = vi.fn();
    const broken = {
      getItem: () => {
        throw new DOMException("denied", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("denied", "SecurityError");
      },
    };
    expect(recoverStaleAction(stale(), { storage: broken, reload })).toBe(false);
    expect(handleActionError(stale(), { deps: { storage: broken, reload } })).toEqual({ text: ru.app.kit.stale.text, stale: true });
    // Запись падает после удачного чтения — тоже без перезагрузки.
    const readOnly = { getItem: () => null, setItem: broken.setItem };
    expect(recoverStaleAction(stale(), { storage: readOnly, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("вне браузера (нет window) — без перезагрузки, { stale: true }", () => {
    expect(recoverStaleAction(stale())).toBe(false);
    expect(handleActionError(stale())).toEqual({ text: ru.app.kit.stale.text, stale: true });
  });
});

describe("handleActionError: чужая ошибка идёт прежним путём", () => {
  it("сбой связи — «Не удалось отправить» или «Нет связи» (online: false); перезагрузки нет", () => {
    const f = fake();
    expect(handleActionError(new TypeError("Failed to fetch"), { online: true, deps: f.deps })).toEqual({ text: ru.app.kit.network.failed, stale: false });
    expect(handleActionError(new TypeError("Failed to fetch"), { online: false, deps: f.deps })).toEqual({ text: ru.app.kit.network.offline, stale: false });
    expect(f.reload).not.toHaveBeenCalled();
    expect(f.data.size).toBe(0);
  });

  it("redirect() в действии — уход, показывать нечего", () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/deals;307;" });
    expect(handleActionError(redirect, { online: false })).toBeNull();
  });
});

describe("isStaleAction и isStaleText: только распознают", () => {
  it("isStaleAction распознаёт UnrecognizedActionError и только (без хранилища и перезагрузки)", () => {
    expect(isStaleAction(stale())).toBe(true);
    expect(isStaleAction(new Error("Server Action was not found on the server"))).toBe(false);
    expect(isStaleAction(null)).toBe(false);
  });

  it("isStaleText узнаёт текст «Сайт обновился…»", () => {
    expect(isStaleText(ru.app.kit.stale.text)).toBe(true);
    expect(isStaleText(ru.app.kit.network.failed)).toBe(false);
    expect(isStaleText(null)).toBe(false);
  });
});
