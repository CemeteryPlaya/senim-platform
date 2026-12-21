import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db";
import { makeClient, makeExecutor, makeOperator } from "../../../../test/factories";
import { freshBrowser } from "../../../../test/factories/identity";
import { signInAs } from "../../../../test/factories/session";
import { guidesStateAction, markGuideAction, unmarkGuidesOffAction } from "./actions";

vi.mock("next/headers", async () => (await import("../../../../test/factories/identity")).nextHeadersMock);

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
});

const keys = async (userId: string) => (await db.guideMark.findMany({ where: { userId }, orderBy: { key: "asc" } })).map((r) => r.key);

describe("markGuideAction", () => {
  it("покупатель и мастер ставят отметку; повтор — без ошибки и без дубля", async () => {
    const client = await makeClient();
    await signInAs(client);
    expect(await markGuideAction("intro:CLIENT")).toEqual({ ok: true, data: undefined });
    expect(await markGuideAction("intro:CLIENT")).toEqual({ ok: true, data: undefined });
    expect(await keys(client.id)).toEqual(["intro:CLIENT"]);

    const master = await makeExecutor();
    freshBrowser({ "user-agent": "vitest" });
    await signInAs(master);
    expect(await markGuideAction("guide:master-home")).toMatchObject({ ok: true });
    expect(await keys(master.id)).toEqual(["guide:master-home"]);
  });

  it("неверный ключ — VALIDATION до проверки сессии: и у гостя, и у вошедшего", async () => {
    expect(await markGuideAction("guide:unknown" as never)).toMatchObject({ ok: false, code: "VALIDATION" });
    const client = await makeClient();
    await signInAs(client);
    expect(await markGuideAction("guides:on" as never)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await keys(client.id)).toEqual([]);
  });

  it("без сессии — UNAUTHENTICATED", async () => {
    expect(await markGuideAction("intro:CLIENT")).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    expect(await db.guideMark.count()).toBe(0);
  });

  it("оператор — FORBIDDEN, отметка не пишется", async () => {
    const operator = await makeOperator();
    await signInAs(operator);
    expect(await markGuideAction("guides:off")).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await keys(operator.id)).toEqual([]);
  });
});

describe("unmarkGuidesOffAction и guidesStateAction", () => {
  it("«Показывать подсказки снова» снимает только «Не показывать подсказки»", async () => {
    const client = await makeClient();
    await signInAs(client);
    await markGuideAction("intro:CLIENT");
    await markGuideAction("guide:buyer-home");
    await markGuideAction("guides:off");
    expect(await guidesStateAction()).toEqual({ ok: true, data: { off: true } });

    expect(await unmarkGuidesOffAction()).toEqual({ ok: true, data: undefined });
    expect(await keys(client.id)).toEqual(["guide:buyer-home", "intro:CLIENT"]);
    expect(await guidesStateAction()).toEqual({ ok: true, data: { off: false } });
    expect(await unmarkGuidesOffAction()).toMatchObject({ ok: true });
  });

  it("чужие отметки не видны и не снимаются", async () => {
    const other = await makeClient();
    await signInAs(other);
    await markGuideAction("guides:off");
    freshBrowser({ "user-agent": "vitest" });
    const client = await makeClient();
    await signInAs(client);
    expect(await guidesStateAction()).toEqual({ ok: true, data: { off: false } });
    await unmarkGuidesOffAction();
    expect(await keys(other.id)).toEqual(["guides:off"]);
  });

  it("гость и оператор — отказ", async () => {
    expect(await guidesStateAction()).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    expect(await unmarkGuidesOffAction()).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    const operator = await makeOperator();
    await signInAs(operator);
    expect(await guidesStateAction()).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await unmarkGuidesOffAction()).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });
});
