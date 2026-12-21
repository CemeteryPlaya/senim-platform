// @vitest-environment jsdom
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/platform/logger";
import { markGuideAction } from "./actions";
import { fireMark } from "./fire";
import { closedInTab } from "./memory";

/** Фоновая отметка (спека 2026-12-15, §4.3, R8): закрытое помнит вкладка, сбой сервера не роняет и не перезагружает экран. */

vi.mock("./actions", () => ({ markGuideAction: vi.fn() }));
vi.mock("@/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const mark = vi.mocked(markGuideAction);
const reload = vi.fn();
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.stubGlobal("location", { ...window.location, reload });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("fireMark", () => {
  it("сначала память вкладки, затем отметка на сервере", async () => {
    mark.mockResolvedValue({ ok: true, data: undefined });
    fireMark("guide:buyer-home");
    expect(closedInTab("guide:buyer-home")).toBe(true);
    expect(mark).toHaveBeenCalledWith("guide:buyer-home");
    await flush();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("отклонённый вызов (сбой сети) не бросает и не перезагружает: logger.warn", async () => {
    mark.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(() => fireMark("intro:CLIENT")).not.toThrow();
    await flush();
    expect(closedInTab("intro:CLIENT")).toBe(true);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("устаревшая вкладка (действие неизвестно серверу) — молча, без перезагрузки", async () => {
    mark.mockRejectedValue(new UnrecognizedActionError("Server Action was not found on the server"));
    fireMark("guide:buyer-deal");
    await flush();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("отказ сервера ({ ok: false }: лимит, роль) — logger.warn, без исключения", async () => {
    mark.mockResolvedValue({ ok: false, code: "RATE_LIMITED", error: "x" });
    fireMark("guide:buyer-offers");
    await flush();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("синхронное исключение вызова не выходит наружу", async () => {
    mark.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(() => fireMark("guide:buyer-chat")).not.toThrow();
    await flush();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
