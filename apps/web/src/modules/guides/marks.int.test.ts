import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { makeClient, makeExecutor } from "../../../test/factories";
import { guideState, markGuide, unmarkGuide } from "./marks";

const rows = (userId: string) => db.guideMark.findMany({ where: { userId }, orderBy: { key: "asc" } });

describe("отметки подсказок", () => {
  it("повторная отметка — одна строка (и параллельно)", async () => {
    const user = await makeClient();
    await markGuide(user, "intro:CLIENT");
    await Promise.all([markGuide(user, "intro:CLIENT"), markGuide(user, "intro:CLIENT")]);
    expect((await rows(user.id)).map((r) => r.key)).toEqual(["intro:CLIENT"]);
  });

  it("guideState — все отметки человека и только его; firstAt — самая ранняя", async () => {
    const user = await makeClient();
    const other = await makeExecutor();
    await markGuide(other, "intro:EXECUTOR");
    await db.guideMark.createMany({
      data: [
        { userId: user.id, key: "guide:buyer-home", createdAt: new Date("2026-12-10T10:00:00Z") },
        { userId: user.id, key: "intro:CLIENT", createdAt: new Date("2026-12-01T10:00:00Z") },
        { userId: user.id, key: "milestone:paid:cmdeal0000000000000000001", createdAt: new Date("2026-12-12T10:00:00Z") },
      ],
    });

    const state = await guideState(user.id);
    expect([...state.marks].sort()).toEqual(["guide:buyer-home", "intro:CLIENT", "milestone:paid:cmdeal0000000000000000001"]);
    expect(state.firstAt).toEqual(new Date("2026-12-01T10:00:00Z"));
  });

  it("без отметок — пустой набор и firstAt = null", async () => {
    const user = await makeClient();
    expect(await guideState(user.id)).toEqual({ marks: new Set(), firstAt: null });
  });

  it("строки вне перечня ключей отбрасываются, но время первой отметки берётся только из допустимых", async () => {
    const user = await makeClient();
    await db.guideMark.createMany({
      data: [
        { userId: user.id, key: "guide:removed-scenario", createdAt: new Date("2026-11-01T00:00:00Z") },
        { userId: user.id, key: "guides:off", createdAt: new Date("2026-12-05T00:00:00Z") },
      ],
    });
    const state = await guideState(user.id);
    expect([...state.marks]).toEqual(["guides:off"]);
    expect(state.firstAt).toEqual(new Date("2026-12-05T00:00:00Z"));
  });

  it("unmarkGuide снимает только «Не показывать подсказки»; повтор безопасен", async () => {
    const user = await makeClient();
    await markGuide(user, "guides:off");
    await markGuide(user, "intro:CLIENT");
    await unmarkGuide(user, "guides:off");
    await unmarkGuide(user, "guides:off");
    expect((await rows(user.id)).map((r) => r.key)).toEqual(["intro:CLIENT"]);
  });

  it("удаление пользователя удаляет его отметки (Cascade)", async () => {
    const user = await makeClient();
    await markGuide(user, "intro:CLIENT");
    await db.user.delete({ where: { id: user.id } });
    expect(await db.guideMark.count({ where: { userId: user.id } })).toBe(0);
  });

  it("61-я отметка за минуту — RATE_LIMITED; лимит у каждого свой", async () => {
    const user = await makeClient();
    const other = await makeClient();
    for (let i = 0; i < 60; i += 1) await markGuide(user, "intro:CLIENT");
    await expect(markGuide(user, "guide:buyer-home")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect((await rows(user.id)).map((r) => r.key)).toEqual(["intro:CLIENT"]);
    await expect(markGuide(other, "intro:CLIENT")).resolves.toBeUndefined();
  });
});
