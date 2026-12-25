import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { cancelRequest, sendOffer } from "@/modules/requests";
import { db } from "@/platform/db";
import { makeClient, makeExecutor } from "../../../../../test/factories";
import { freshBrowser } from "../../../../../test/factories/identity";
import { makeExecutorWithTerms, makeOpenRequest, offerInput } from "../../../../../test/factories/requests";
import { signInAs } from "../../../../../test/factories/session";
import { cancelRequestAction, chooseOfferSort, repeatRequestAction } from "./actions";

vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
});

async function openRequestWithOffer() {
  const client = await makeClient();
  const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
  await sendOffer(await makeExecutorWithTerms("COMFORT"), offerInput(requestId));
  return { client, requestId };
}

describe("cancelRequestAction", () => {
  it("отменяет заявку, предложения отклоняются, событие аудита одно", async () => {
    const { client, requestId } = await openRequestWithOffer();
    await signInAs(client);
    expect(await cancelRequestAction({ requestId })).toEqual({ ok: true, data: undefined });
    expect((await db.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("CANCELLED");
    expect((await db.offer.findMany({ where: { requestId } })).map((o) => o.status)).toEqual(["DECLINED"]);
    expect(await db.auditEvent.count({ where: { action: "request.cancelled", scope: `request:${requestId}` } })).toBe(1);
  });

  it("двойное нажатие: один эффект, второй вызов — конфликт, а не вторая отмена", async () => {
    const { client, requestId } = await openRequestWithOffer();
    await signInAs(client);
    const results = await Promise.all([cancelRequestAction({ requestId }), cancelRequestAction({ requestId })]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const failed = results.find((r) => !r.ok);
    expect(failed && !failed.ok ? failed.code : null).toBe("CONFLICT");
    expect(await db.auditEvent.count({ where: { action: "request.cancelled", scope: `request:${requestId}` } })).toBe(1);
    // Повтор после отмены — тоже конфликт, состояние то же.
    const again = await cancelRequestAction({ requestId });
    expect(again.ok).toBe(false);
    expect((await db.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("CANCELLED");
  });

  it("чужая заявка: не найдена, статус не меняется", async () => {
    const { requestId } = await openRequestWithOffer();
    await signInAs(await makeClient("Нурланов Айдос Ержанович"));
    const result = await cancelRequestAction({ requestId });
    expect(result.ok ? null : result.code).toBe("NOT_FOUND");
    expect((await db.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("OPEN");
  });

  it("мастер не может отменить заявку", async () => {
    const { requestId } = await openRequestWithOffer();
    await signInAs(await makeExecutor());
    expect((await cancelRequestAction({ requestId })).ok).toBe(false);
    expect((await db.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("OPEN");
  });

  it("плохой вход отклоняет схема, до базы дело не доходит", async () => {
    await signInAs(await makeClient());
    const result = await cancelRequestAction({ requestId: "" });
    expect(result.ok ? null : result.code).toBe("VALIDATION");
  });
});

describe("repeatRequestAction", () => {
  it("отменённая заявка — новый черновик и переход к нему; повтор с тем же ключом — тот же черновик", async () => {
    const client = await makeClient();
    const requestId = await makeOpenRequest(client);
    await cancelRequest(client, { requestId });
    await signInAs(client);
    const input = { requestId, clientKey: randomUUID() };
    const first = await repeatRequestAction(input).catch((e: { digest: string }) => e.digest);
    const draft = await db.request.findFirstOrThrow({ where: { clientId: client.id, status: "DRAFT" } });
    expect(first).toContain(`/requests/new?draft=${draft.id}&repeated=1`);
    expect(await repeatRequestAction(input).catch((e: { digest: string }) => e.digest)).toBe(first);
    expect(await db.request.count({ where: { clientId: client.id } })).toBe(2);
  });

  it("открытая заявка — конфликт, чужая — не найдена, ключ не UUID — отказ схемы", async () => {
    const client = await makeClient();
    const requestId = await makeOpenRequest(client);
    await signInAs(client);
    expect(await repeatRequestAction({ requestId, clientKey: randomUUID() })).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(await repeatRequestAction({ requestId, clientKey: "1" })).toMatchObject({ ok: false, code: "VALIDATION" });
    await signInAs(await makeClient());
    expect(await repeatRequestAction({ requestId, clientKey: randomUUID() })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("chooseOfferSort", () => {
  it("ведёт на карточку заявки с сортировкой в адресе", async () => {
    const { client, requestId } = await openRequestWithOffer();
    await signInAs(client);
    await expect(chooseOfferSort(requestId, "duration")).rejects.toMatchObject({
      digest: expect.stringContaining(`/requests/${requestId}?sort=duration`),
    });
  });

  it("неизвестная сортировка отклоняется схемой: перехода нет", async () => {
    const { client, requestId } = await openRequestWithOffer();
    await signInAs(client);
    // @ts-expect-error неверное значение нарочно: проверяем схему на сервере
    await expect(chooseOfferSort(requestId, "cheap")).resolves.toBeUndefined();
  });
});
