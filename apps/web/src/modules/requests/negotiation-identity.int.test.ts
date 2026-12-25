import { beforeEach, describe, expect, it, vi } from "vitest";
import { testIin } from "@/seed/kz-id";
import { ru } from "@/i18n/ru";
import { db } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { makeUser } from "../../../test/factories";
import { freshBrowser } from "../../../test/factories/identity";
import { makeExecutorWithTerms, makeOpenRequest, offerInput, openProposal } from "../../../test/factories/requests";
import { signInAs } from "../../../test/factories/session";
import { identityFake } from "../../../test/stubs/identity";
import { acceptPrice, proposePrice, sendOffer, withdrawPrice } from "./index";

vi.mock("next/headers", async () => (await import("../../../test/factories/identity")).nextHeadersMock);

beforeEach(() => freshBrowser());

/**
 * Спека 2026-12-13, п. 7.1–7.2: сделка (и её оферта) не создаётся, пока у покупателя нет ФИО и ИИН. Покупатель передаёт их
 * при «Принять цену» и «Предложить свою цену»; запись в identity — после проверки шага чтением и только от покупателя.
 */

const t = ru.identity.clientIdentity;
const e = ru.requests.errors;
const IIN = testIin("880515", 4, 33);
const identity = { fullName: "Сапаров Ерлан", iin: IIN };

async function errorOf(p: Promise<unknown>): Promise<AppError> {
  const err = await p.then(
    () => null,
    (x: unknown) => x,
  );
  if (!(err instanceof AppError)) throw new Error(`ожидалась AppError, получено: ${String(err)}`);
  return err;
}

const recordPersonCalls = () => identityFake.calls.filter((c) => c.method === "recordPerson").length;
const proposalsOf = (offerId: string) => db.priceProposal.findMany({ where: { offerId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });

/** Покупатель после входа «телефон + имя»: ФИО и ИИН нет; сессия — в cookie (identity пишет личность того, чья сессия). */
async function newBuyer() {
  const client = await makeUser("CLIENT", { identity: false });
  await signInAs(client);
  return client;
}

/** Открытая заявка покупателя и отклик мастера за 500 000 ₸ (цена отклика — открытое предложение мастера). */
async function offered(client: Awaited<ReturnType<typeof newBuyer>>) {
  const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
  const executor = await makeExecutorWithTerms("COMFORT");
  const { offerId } = await sendOffer(executor, offerInput(requestId, 500_000));
  return { requestId, executor, offerId, proposalId: (await openProposal(offerId)).id };
}

/** Своя цена покупателя прямой вставкой: через proposePrice покупатель без ФИО и ИИН её не создаст. */
async function buyerProposal(offerId: string, clientId: string, amountTiyn = 450_000_00n) {
  await db.priceProposal.updateMany({ where: { offerId, status: "PROPOSED" }, data: { status: "SUPERSEDED" } });
  return db.priceProposal.create({ data: { offerId, authorId: clientId, party: "CLIENT", amountTiyn } });
}

const IDENTITY_FIELDS = { fullName: [t.fullNameRequired], iin: [t.iinRequired] };

describe("«Принять цену» покупателем без ФИО и ИИН", () => {
  it("без данных — IDENTITY_REQUIRED у обоих полей; сделки нет, предложение ждёт ответа, identity не зовётся", async () => {
    const client = await newBuyer();
    const { requestId, proposalId } = await offered(client);
    const err = await errorOf(acceptPrice(client, { proposalId }));
    expect([err.code, err.message, err.details]).toEqual(["VALIDATION", t.required, { reason: "IDENTITY_REQUIRED", source: "person", fieldErrors: IDENTITY_FIELDS }]);
    expect(await db.deal.count({ where: { requestId } })).toBe(0);
    expect((await db.priceProposal.findUniqueOrThrow({ where: { id: proposalId } })).status).toBe("PROPOSED");
    expect((await db.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("OPEN");
    expect(recordPersonCalls()).toBe(0);
  });

  it("с ФИО и ИИН — запись личности и сделка одной операцией", async () => {
    const client = await newBuyer();
    const { requestId, proposalId } = await offered(client);
    const { dealId } = await acceptPrice(client, { proposalId, identity });
    expect(await db.deal.findUniqueOrThrow({ where: { id: dealId } })).toMatchObject({ requestId });
    expect(await db.user.findUniqueOrThrow({ where: { id: client.id } })).toMatchObject({ fullName: identity.fullName, iinLast4: IIN.slice(-4) });
    expect(identityFake.personOf(client.id)).toMatchObject({ fullName: identity.fullName, iinLast4: IIN.slice(-4) });
  });

  it("ФИО записано, ИИН нет: без данных — ошибка только у поля ИИН; с ИИН и ФИО пользователя — сделка", async () => {
    const client = await newBuyer();
    await db.user.update({ where: { id: client.id }, data: { fullName: "Сапаров Ерлан" } });
    const { requestId, proposalId } = await offered(client);
    expect((await errorOf(acceptPrice(client, { proposalId }))).details?.["fieldErrors"]).toEqual({ iin: [t.iinRequired] });
    await acceptPrice(client, { proposalId, identity: { fullName: "Сапаров Ерлан", iin: IIN } });
    expect(await db.deal.count({ where: { requestId } })).toBe(1);
  });

  it("мёртвое предложение (мастер отозвал) — отказ шага, личность не записана", async () => {
    const client = await newBuyer();
    const { executor, proposalId } = await offered(client);
    await withdrawPrice(executor, { proposalId });
    const err = await errorOf(acceptPrice(client, { proposalId, identity }));
    expect(err.code).toBe("CONFLICT");
    expect(err.details?.["source"]).toBeUndefined();
    expect(recordPersonCalls()).toBe(0);
    expect(await db.user.findUniqueOrThrow({ where: { id: client.id } })).toMatchObject({ fullName: null, iinLast4: null });
  });

  it("своё предложение — прежний отказ ownProposal раньше проверки личности (с полями и без), записи нет", async () => {
    const client = await newBuyer();
    const { offerId } = await offered(client);
    const own = await buyerProposal(offerId, client.id);
    for (const input of [{ proposalId: own.id }, { proposalId: own.id, identity }]) {
      const err = await errorOf(acceptPrice(client, input));
      expect([err.code, err.message]).toEqual(["FORBIDDEN", e.ownProposal]);
    }
    expect(recordPersonCalls()).toBe(0);
  });

  it("двойной клик «Принять цену» с ФИО и ИИН — одна сделка, личность записана один раз", async () => {
    const client = await newBuyer();
    const { requestId, proposalId } = await offered(client);
    const results = await Promise.allSettled([acceptPrice(client, { proposalId, identity }), acceptPrice(client, { proposalId, identity })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: expect.objectContaining({ code: "CONFLICT" }) });
    expect(await db.deal.count({ where: { requestId } })).toBe(1);
    expect(identityFake.auditEvents.filter((a) => a.action === "user.identity.recorded")).toHaveLength(1);
  });

  it("«ИИН занят» — у поля iin, сделки нет", async () => {
    const owner = await newBuyer();
    const first = await offered(owner);
    await acceptPrice(owner, { proposalId: first.proposalId, identity });

    const client = await newBuyer();
    const { requestId, proposalId } = await offered(client);
    const err = await errorOf(acceptPrice(client, { proposalId, identity: { fullName: "Петров Пётр", iin: IIN } }));
    expect([err.code, err.details?.["fieldErrors"], err.details?.["source"]]).toEqual(["CONFLICT", { iin: [t.iinTaken] }, "person"]);
    expect(await db.deal.count({ where: { requestId } })).toBe(0);
  });
});

describe("«Предложить свою цену» покупателем без ФИО и ИИН", () => {
  it("без данных — IDENTITY_REQUIRED, нового предложения нет, цена мастера ждёт ответа", async () => {
    const client = await newBuyer();
    const { offerId } = await offered(client);
    const err = await errorOf(proposePrice(client, { offerId, amountKzt: 450_000 }));
    expect([err.code, err.details?.["reason"], err.details?.["fieldErrors"]]).toEqual(["VALIDATION", "IDENTITY_REQUIRED", IDENTITY_FIELDS]);
    expect((await proposalsOf(offerId)).map((p) => [p.party, p.status])).toEqual([["EXECUTOR", "PROPOSED"]]);
    expect(recordPersonCalls()).toBe(0);
  });

  it("с ФИО и ИИН — запись и встречная цена", async () => {
    const client = await newBuyer();
    const { offerId } = await offered(client);
    await proposePrice(client, { offerId, amountKzt: 450_000, identity });
    expect((await proposalsOf(offerId)).map((p) => [p.party, p.status])).toEqual([
      ["EXECUTOR", "SUPERSEDED"],
      ["CLIENT", "PROPOSED"],
    ]);
    expect(await db.user.findUniqueOrThrow({ where: { id: client.id } })).toMatchObject({ fullName: identity.fullName, iinLast4: IIN.slice(-4) });
  });

  it("та же цена, что у мастера, — прежний отказ sameAmount раньше проверки личности, записи нет", async () => {
    const client = await newBuyer();
    const { offerId } = await offered(client);
    for (const input of [{ offerId, amountKzt: 500_000 }, { offerId, amountKzt: 500_000, identity }]) {
      const err = await errorOf(proposePrice(client, input));
      expect([err.code, err.message]).toEqual(["VALIDATION", e.sameAmount]);
    }
    expect(recordPersonCalls()).toBe(0);
  });

  it("цена выше открытой цены мастера — отказ раньше записи личности: ИИН не записан, новой цены нет", async () => {
    const client = await newBuyer();
    const { offerId } = await offered(client);
    for (const input of [{ offerId, amountKzt: 500_001 }, { offerId, amountKzt: 500_001, identity }]) {
      const err = await errorOf(proposePrice(client, input));
      expect([err.code, err.details]).toEqual(["VALIDATION", { reason: "aboveMasterPrice", priceTiyn: "50000000" }]);
    }
    expect(recordPersonCalls()).toBe(0);
    expect(await proposalsOf(offerId)).toHaveLength(1);
  });

  it("своя цена ждёт ответа — прежний отказ waitAnswer раньше проверки личности, записи нет", async () => {
    const client = await newBuyer();
    const { offerId } = await offered(client);
    await buyerProposal(offerId, client.id);
    for (const input of [{ offerId, amountKzt: 430_000 }, { offerId, amountKzt: 430_000, identity }]) {
      const err = await errorOf(proposePrice(client, input));
      expect([err.code, err.message]).toEqual(["FORBIDDEN", e.waitAnswer]);
    }
    expect(recordPersonCalls()).toBe(0);
  });
});

describe("мастер и личность покупателя", () => {
  it("ФИО и ИИН от мастера — отказ VALIDATION без записи (и в принятии, и в своей цене)", async () => {
    const client = await newBuyer();
    const { executor, offerId } = await offered(client);
    const own = await buyerProposal(offerId, client.id);
    await signInAs(executor);
    expect((await errorOf(acceptPrice(executor, { proposalId: own.id, identity }))).code).toBe("VALIDATION");
    expect((await errorOf(proposePrice(executor, { offerId, amountKzt: 470_000, identity }))).code).toBe("VALIDATION");
    expect(recordPersonCalls()).toBe(0);
    expect(identityFake.personOf(executor.id).iinLast4).not.toBe(IIN.slice(-4));
    expect(await db.deal.count()).toBe(0);
  });

  it("мастер принимает цену покупателя без ФИО и ИИН — CLIENT_IDENTITY_MISSING, сделки нет, цена ждёт ответа", async () => {
    const client = await newBuyer();
    const { executor, requestId, offerId } = await offered(client);
    const own = await buyerProposal(offerId, client.id);
    const err = await errorOf(acceptPrice(executor, { proposalId: own.id }));
    expect([err.code, err.message, err.details]).toEqual(["CONFLICT", t.clientMissing, { reason: "CLIENT_IDENTITY_MISSING" }]);
    expect(await db.deal.count({ where: { requestId } })).toBe(0);
    expect((await db.priceProposal.findUniqueOrThrow({ where: { id: own.id } })).status).toBe("PROPOSED");
  });

  it("мастер принимает цену покупателя с ФИО и ИИН — сделка, как раньше", async () => {
    const client = await newBuyer();
    const { executor, requestId, offerId } = await offered(client);
    await proposePrice(client, { offerId, amountKzt: 450_000, identity });
    const own = await openProposal(offerId);
    await acceptPrice(executor, { proposalId: own.id });
    expect(await db.deal.count({ where: { requestId } })).toBe(1);
  });
});

describe("полный ИИН не хранится в базе web", () => {
  it("после принятия цены с ФИО и ИИН ни одна строка ни одной таблицы не содержит полного ИИН", async () => {
    const client = await newBuyer();
    const { proposalId } = await offered(client);
    await acceptPrice(client, { proposalId, identity });
    const tables = await db.$queryRaw<{ name: string }[]>`select table_name as name from information_schema.tables where table_schema = current_schema() and table_type = 'BASE TABLE'`;
    expect(tables.length).toBeGreaterThan(10);
    const leaks: string[] = [];
    for (const { name } of tables) {
      const quoted = `"${name.replace(/"/g, '""')}"`;
      const rows = await db.$queryRawUnsafe<{ n: bigint }[]>(`select count(*) as n from ${quoted} t where row_to_json(t)::text like $1`, `%${IIN}%`);
      if (Number(rows[0]?.n ?? 0) > 0) leaks.push(name);
    }
    expect(leaks).toEqual([]);
    // Сверка самой проверки: последние 4 цифры в проекции есть — поиск работает.
    const last4 = await db.$queryRawUnsafe<{ n: bigint }[]>(`select count(*) as n from "User" t where row_to_json(t)::text like $1`, `%${IIN.slice(-4)}%`);
    expect(Number(last4[0]?.n)).toBeGreaterThan(0);
    expect(JSON.stringify(identityFake.auditEvents)).not.toContain(IIN);
  });
});
