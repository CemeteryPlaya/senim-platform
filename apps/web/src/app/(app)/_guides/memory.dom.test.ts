// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Память вкладки (спека 2026-12-15, §4.3): закрытое в этой вкладке не возвращается при «Назад» из кэша роутера. */

const KEY = "senim:guides-closed";

async function fresh() {
  vi.resetModules();
  return import("./memory");
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("memory", () => {
  it("закрытое помнится в модуле и в sessionStorage (JSON-массив)", async () => {
    const { closedInTab, closeInTab } = await fresh();
    expect(closedInTab("guide:buyer-home")).toBe(false);
    closeInTab("guide:buyer-home");
    closeInTab("guide:buyer-home");
    closeInTab("intro:CLIENT");
    expect(closedInTab("guide:buyer-home")).toBe(true);
    expect(closedInTab("intro:CLIENT")).toBe(true);
    expect(closedInTab("intro:EXECUTOR")).toBe(false);
    expect(JSON.parse(sessionStorage.getItem(KEY) ?? "null")).toEqual(["guide:buyer-home", "intro:CLIENT"]);
  });

  it("«закрыто» переживает новый импорт модуля (перезагрузка страницы) через sessionStorage", async () => {
    (await fresh()).closeInTab("guide:buyer-deal");
    const again = await fresh();
    expect(again.closedInTab("guide:buyer-deal")).toBe(true);
    expect(again.closedInTab("guide:buyer-home")).toBe(false);
  });

  it("мусор в sessionStorage не ломает: чужие строки и не-массив пропускаются", async () => {
    sessionStorage.setItem(KEY, JSON.stringify(["guide:buyer-home", 5, "что-то", "intro:CLIENT"]));
    const memory = await fresh();
    expect(memory.closedInTab("guide:buyer-home")).toBe(true);
    expect(memory.closedInTab("intro:CLIENT")).toBe(true);
    sessionStorage.setItem(KEY, "{не json");
    const broken = await fresh();
    expect(broken.closedInTab("guide:buyer-home")).toBe(false);
    broken.closeInTab("guide:buyer-home");
    expect(broken.closedInTab("guide:buyer-home")).toBe(true);
  });

  it("сбой sessionStorage (запрещён, переполнен) не бросает: память модуля работает", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const memory = await fresh();
    expect(() => memory.closedInTab("guide:buyer-home")).not.toThrow();
    expect(() => memory.closeInTab("guide:buyer-home")).not.toThrow();
    expect(memory.closedInTab("guide:buyer-home")).toBe(true);
  });
});

describe("memory: память принадлежит человеку (выход — без перезагрузки вкладки)", () => {
  const OWNER = "senim:guides-owner";

  it("закрыто человеком A → вкладку занял B: ключ не закрыт, sessionStorage очищен и помечен B", async () => {
    const memory = await fresh();
    memory.bindTabMemory("user-a");
    memory.closeInTab("guide:buyer-home");
    memory.bindTabMemory("user-b");
    expect(memory.closedInTab("guide:buyer-home")).toBe(false);
    expect(JSON.parse(sessionStorage.getItem(KEY) ?? "[]")).toEqual([]);
    expect(sessionStorage.getItem(OWNER)).toBe("user-b");
    // A вернулся после B: память вкладки уже не его (отметки придут с сервера).
    memory.bindTabMemory("user-a");
    expect(memory.closedInTab("guide:buyer-home")).toBe(false);
  });

  it("тот же человек — память остаётся, и после перезагрузки вкладки тоже", async () => {
    const memory = await fresh();
    memory.bindTabMemory("user-a");
    memory.closeInTab("guide:buyer-home");
    memory.bindTabMemory("user-a");
    expect(memory.closedInTab("guide:buyer-home")).toBe(true);
    const reloaded = await fresh();
    reloaded.bindTabMemory("user-a");
    expect(reloaded.closedInTab("guide:buyer-home")).toBe(true);
  });

  it("после перезагрузки вкладку занял другой: закрытое прежним не читается", async () => {
    const memory = await fresh();
    memory.bindTabMemory("user-a");
    memory.closeInTab("guide:buyer-home");
    const reloaded = await fresh();
    reloaded.bindTabMemory("user-b");
    expect(reloaded.closedInTab("guide:buyer-home")).toBe(false);
  });

  it("память без владельца (старая запись вкладки) — чужая для первого же человека", async () => {
    sessionStorage.setItem(KEY, JSON.stringify(["guide:buyer-home"]));
    const memory = await fresh();
    memory.bindTabMemory("user-a");
    expect(memory.closedInTab("guide:buyer-home")).toBe(false);
  });

  it("sessionStorage недоступен: смена человека всё равно чистит память модуля", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const memory = await fresh();
    memory.bindTabMemory("user-a");
    memory.closeInTab("guide:buyer-home");
    expect(memory.closedInTab("guide:buyer-home")).toBe(true);
    expect(() => memory.bindTabMemory("user-b")).not.toThrow();
    expect(memory.closedInTab("guide:buyer-home")).toBe(false);
  });
});
