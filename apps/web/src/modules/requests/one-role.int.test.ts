import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import type { CurrentUser } from "@/modules/identity";
import { db, transaction } from "@/platform/db";
import { makeClient, makeExecutor } from "../../../test/factories";
import { setEnv } from "../../../test/factories/identity";
import { makeDraft, makeExecutorWithTerms, makeFurnitureType, makeOpenRequest, offerInput, openProposal } from "../../../test/factories/requests";
import { acceptPrice, cancelRequest, deleteDraft, inviteExecutor, listMyRequests, publishRequest, repeatRequest, saveDraftStep, sendOffer, sendToAll } from "./index";

/**
 * Мастер не заказывает (ADR-023): с анкетой на проверке или одобренной новых заказов нет ни одним путём модуля, а прежние
 * заказы доводятся до конца. После отказа и без анкеты — всё как у покупателя.
 */

type Status = "PENDING" | "APPROVED" | "REJECTED";

const refused = expect.objectContaining({ code: "FORBIDDEN", message: ru.oneRole.errors.masterCannotOrder });

// Правило закрыто флагом до решения владельца.
beforeEach(() => setEnv({ FEATURE_ONE_ROLE: "true" }));

/** Покупатель становится мастером: профиль от чужой фабрики переписывается на него, активной остаётся роль покупателя. */
async function becomes(client: CurrentUser, status: Status): Promise<void> {
  const donor = await makeExecutor({ segment: "COMFORT", status });
  await db.executorProfile.update({ where: { id: donor.executor.id }, data: { userId: client.id } });
  await db.user.update({ where: { id: client.id }, data: { roles: ["CLIENT", "EXECUTOR"] } });
}

const start = async (client: CurrentUser) =>
  saveDraftStep(client, { requestId: null, step: { screen: "start", furnitureTypeId: (await makeFurnitureType()).id, customType: null, style: null, advanced: null } });

const statusOf = async (id: string) => (await db.request.findUniqueOrThrow({ where: { id } })).status;

describe.each(["PENDING", "APPROVED"] as const)("анкета мастера %s: новых заказов нет", (status) => {
  it("не создаёт черновик и не меняет прежний, не отправляет его и не показывает всем", async () => {
    const client = await makeClient();
    const draft = await makeDraft(client);
    await becomes(client, status);

    await expect(start(client)).rejects.toThrow(refused);
    await expect(saveDraftStep(client, { requestId: draft, step: { screen: "send" } })).rejects.toThrow(refused);
    await expect(publishRequest(client, { requestId: draft })).rejects.toThrow(refused);
    await expect(sendToAll(client, { requestId: draft })).rejects.toThrow(refused);

    expect(await db.request.count({ where: { clientId: client.id } })).toBe(1);
    expect(await statusOf(draft)).toBe("DRAFT");
  });

  it("не повторяет отменённую заявку и не приглашает мастера к открытой", async () => {
    const client = await makeClient();
    const cancelled = await makeOpenRequest(client);
    await cancelRequest(client, { requestId: cancelled });
    const open = await makeOpenRequest(client, { segment: "COMFORT" });
    const other = await makeExecutor({ segment: "COMFORT" });
    await becomes(client, status);

    await expect(repeatRequest(client, { requestId: cancelled, clientKey: randomUUID() })).rejects.toThrow(refused);
    await expect(inviteExecutor(client, { requestId: open, publicNumber: other.executor.publicNumber })).rejects.toThrow(refused);

    expect(await db.request.count({ where: { clientId: client.id } })).toBe(2);
    expect(await db.requestInvitation.count()).toBe(0);
  });

  it("прежние заказы — до конца: видит, принимает цену и получает сделку, отменяет, удаляет черновик", async () => {
    const client = await makeClient();
    const [dealt, dropped, draft] = [await makeOpenRequest(client, { segment: "COMFORT" }), await makeOpenRequest(client), await makeDraft(client)];
    const master = await makeExecutorWithTerms("COMFORT");
    const { offerId } = await sendOffer(master, offerInput(dealt));
    await becomes(client, status);

    expect(await listMyRequests(client)).toHaveLength(3);
    const { dealId } = await acceptPrice(client, { proposalId: (await openProposal(offerId)).id });
    await cancelRequest(client, { requestId: dropped });
    await deleteDraft(client, { requestId: draft });

    expect(await db.deal.findUniqueOrThrow({ where: { id: dealId } })).toMatchObject({ clientId: client.id, status: "CREATED" });
    expect(await statusOf(dropped)).toBe("CANCELLED");
    expect(await statusOf(draft)).toBe("CANCELLED");
  });
});

it("флаг oneRole выключен (по умолчанию): одобренный мастер заводит черновик и приглашает мастера, как в ADR-004", async () => {
  setEnv({ FEATURE_ONE_ROLE: undefined });
  const client = await makeClient();
  await becomes(client, "APPROVED");
  await expect(start(client)).resolves.toBeDefined();
  const open = await makeOpenRequest(client, { segment: "COMFORT" });
  const other = await makeExecutor({ segment: "COMFORT" });
  await inviteExecutor(client, { requestId: open, publicNumber: other.executor.publicNumber });
  expect(await db.requestInvitation.count()).toBe(1);
});

it("мастеру отказали — заказывает как покупатель", async () => {
  const client = await makeClient();
  await becomes(client, "REJECTED");
  const id = await makeOpenRequest(client, { segment: "COMFORT" });
  const other = await makeExecutor({ segment: "COMFORT" });

  await inviteExecutor(client, { requestId: id, publicNumber: other.executor.publicNumber });
  await cancelRequest(client, { requestId: id });
  await expect(repeatRequest(client, { requestId: id, clientKey: randomUUID() })).resolves.toMatchObject({ requestId: expect.any(String) });
});

it("анкету подают, пока отправляется заявка: отправка ждёт блокировку строки человека и получает отказ", async () => {
  const client = await makeClient();
  const draft = await makeDraft(client);
  const donor = await makeExecutor({ status: "PENDING" });
  let publishing: Promise<unknown> = Promise.resolve();
  let settled = false;

  await transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${client.id} FOR UPDATE`;
    publishing = publishRequest(client, { requestId: draft }).then(
      () => "published",
      (e: unknown) => e,
    );
    void publishing.then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(settled).toBe(false);
    await tx.executorProfile.update({ where: { id: donor.executor.id }, data: { userId: client.id } });
  });

  expect(await publishing).toEqual(refused);
  expect(await statusOf(draft)).toBe("DRAFT");
});
