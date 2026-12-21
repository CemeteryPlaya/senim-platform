import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/platform/logger";
import { formatSigexSession, parseSigexSession } from "./sigex-session";

afterEach(() => vi.restoreAllMocks());

describe("сессия подписи SIGEX", () => {
  it.each([
    [{ doc: "AbC123", op: "x-Y_1" }, "sx1.AbC123.op.x-Y_1"],
    [{ doc: "AbC123", sign: 7 }, "sx1.AbC123.sign.7"],
  ])("формат и разбор %o", (session, text) => {
    expect(formatSigexSession(session)).toBe(text);
    expect(parseSigexSession(text)).toEqual(session);
  });

  it("крайние длины принимаются", () => {
    const text = `sx1.${"d".repeat(64)}.op.${"o".repeat(128)}`;
    expect(parseSigexSession(text)).toEqual({ doc: "d".repeat(64), op: "o".repeat(128) });
  });

  it.each([
    ["пробел в документе", "sx1.a b.op.x"],
    ["signId не число", "sx1.AbC123.sign.x"],
    ["отрицательный signId", "sx1.AbC123.sign.-1"],
    ["документ длиннее 64", `sx1.${"d".repeat(65)}.op.x`],
    ["операция длиннее 128", `sx1.AbC123.op.${"o".repeat(129)}`],
    ["signId длиннее 18 цифр", `sx1.AbC123.sign.${"1".repeat(19)}`],
    ["signId теряет точность в number", `sx1.AbC123.sign.${"9".repeat(18)}`],
    ["путь в операции", "sx1.AbC123.op.../../x"],
    ["перевод строки в конце", "sx1.AbC123.op.x\n"],
    ["другая версия", "sx2.AbC123.op.x"],
    ["формат мока", `eyJhIjoxfQ.${"a".repeat(64)}`],
    ["пусто", ""],
  ])("не сессия: %s", (_name, text) => {
    expect(parseSigexSession(text)).toBeNull();
  });

  it("идентификатор SIGEX вне грамматики — отказ сразу, а не после подписи в телефоне", () => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    expect(() => formatSigexSession({ doc: "AbC123", op: "a.b" })).toThrow(expect.objectContaining({ name: "SigexError", kind: "unavailable" }));
    expect(error).toHaveBeenCalledTimes(1);
  });
});
