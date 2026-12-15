import { beforeEach, describe, expect, it, vi } from "vitest";
import { guideState, type GuideState } from "@/modules/guides";
import { db } from "@/platform/db";
import { logger } from "@/platform/logger";
import { makeClient, makeExecutor, makeOperator } from "../../../../test/factories";
import { guideProps } from "./screen";

/** Пропсы `GuideMount` для экрана (спека 2026-12-15, §4.3): одно чтение отметок, только ключи экрана. */

const real = vi.hoisted(() => ({ guideState: null as null | typeof import("@/modules/guides").guideState }));
vi.mock("@/modules/guides", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/modules/guides")>();
  real.guideState = mod.guideState;
  return { ...mod, guideState: vi.fn(mod.guideState) };
});

const read = vi.mocked(guideState);
const markAll = (userId: string, keys: string[]) => db.guideMark.createMany({ data: keys.map((key) => ({ userId, key })) });

beforeEach(() => {
  vi.restoreAllMocks();
  read.mockReset();
  if (real.guideState) read.mockImplementation(real.guideState);
});

describe("guideProps", () => {
  it("не покупатель и не мастер → null (без чтения отметок)", async () => {
    const operator = await makeOperator();
    expect(await guideProps(operator, { device: "mobile", scenario: "buyer-home", intro: true })).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("в marks — только ключи экрана: guide:<сценарий>, intro:<роль> (если экран показывает знакомство), guides:off, ключи «Готово»", async () => {
    const client = await makeClient();
    await markAll(client.id, [
      "guide:buyer-home",
      "guide:buyer-deal",
      "intro:CLIENT",
      "guides:off",
      "milestone:paid:d1",
      "milestone:accepted:d2",
      "progress:profile-partial",
    ]);
    const milestones = vi.fn(async () => [{ key: "milestone:paid:d1" as const, title: "Деньги в банке под защитой", next: "Дальше." }]);
    const props = await guideProps(client, { device: "desktop", scenario: "buyer-home", intro: true, milestones });
    expect(props).not.toBeNull();
    expect(props?.role).toBe("CLIENT");
    expect(props?.device).toBe("desktop");
    expect(props?.scenario).toBe("buyer-home");
    expect(props?.intro).toBe(true);
    expect([...(props?.marks ?? [])].sort()).toEqual(["guide:buyer-home", "guides:off", "intro:CLIENT", "milestone:paid:d1"]);
    expect(props?.milestones).toEqual([{ key: "milestone:paid:d1", title: "Деньги в банке под защитой", next: "Дальше." }]);
    // «Готово» получает уже прочитанное состояние — отметки повторно не читаются.
    expect(milestones).toHaveBeenCalledTimes(1);
    const [state] = milestones.mock.calls[0] as unknown as [GuideState];
    expect(state.marks.has("milestone:accepted:d2")).toBe(true);
  });

  it("без знакомства intro:<роль> не уходит; мастер — роль EXECUTOR, сценарий null", async () => {
    const master = await makeExecutor();
    await markAll(master.id, ["intro:EXECUTOR", "guide:master-home"]);
    const props = await guideProps(master, { device: "mobile", scenario: null });
    expect(props).toEqual({ device: "mobile", scenario: null, role: "EXECUTOR", marks: [], intro: false, milestones: [] });
  });

  it("keep: ключи, нужные экрану сверх подсказок (готовность профиля), уходят в marks, если стоят", async () => {
    const master = await makeExecutor();
    await markAll(master.id, ["progress:profile-partial", "guide:master-profile"]);
    const props = await guideProps(master, { device: "mobile", scenario: null, keep: ["progress:profile-partial"] });
    expect(props?.marks).toEqual(["progress:profile-partial"]);
    const other = await makeExecutor();
    expect((await guideProps(other, { device: "mobile", scenario: null, keep: ["progress:profile-partial"] }))?.marks).toEqual([]);
  });

  it("одно чтение отметок на экран", async () => {
    const client = await makeClient();
    await guideProps(client, { device: "mobile", scenario: "buyer-deal", milestones: async () => [] });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("сбой чтения отметок → logger.warn и null: экран рисуется без подсказок", async () => {
    const client = await makeClient();
    read.mockRejectedValue(new Error("db down"));
    const warn = vi.spyOn(logger, "warn");
    expect(await guideProps(client, { device: "mobile", scenario: "buyer-home" })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("сбой «Готово» → logger.warn, подсказки экрана остаются, «Готово» нет", async () => {
    const client = await makeClient();
    const warn = vi.spyOn(logger, "warn");
    const props = await guideProps(client, {
      device: "mobile",
      scenario: "buyer-home",
      milestones: async () => {
        throw new Error("journal down");
      },
    });
    expect(props?.scenario).toBe("buyer-home");
    expect(props?.milestones).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
