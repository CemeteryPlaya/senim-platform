import { describe, expect, it } from "vitest";
import type { DisputeOutcome, MoneyTransactionType } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { formatTiyn } from "@/features/format/format";
import { actorOf, type CurrentUser } from "@/modules/identity";
import { computeDealMoney, computeSplit, failManualOperation } from "@/modules/payments";
import { SMS_KINDS } from "@/modules/notifications";
import { db, transaction } from "@/platform/db";
import { makeOperator } from "../../../test/factories";
import { confirmPending, dealAt, dealOf, makeDeal, PRICE, signAct } from "../../../test/factories/deal";
import { createDeal, onMoneySettled, openDispute, payForDeal, resolveDispute } from "./index";

/** Уведомления сделки: кому, сколько и какими словами. Заказ назван текстом и номером, суммы — только в тексте. */

const REASON = "Неверный БИК 000000000";
const money = computeDealMoney(PRICE);
const n = ru.payments.notify;

const orderOf = async (dealId: string) => {
  const deal = await dealOf(dealId);
  return ru.deal.notify.order(deal.title, deal.number);
};
const noticesOf = (userId: string, since = new Date(0)) =>
  db.notification.findMany({ where: { userId, createdAt: { gt: since } }, orderBy: { createdAt: "asc" }, select: { kind: true, title: true, body: true, link: true } });
const lastAt = async () => (await db.notification.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }))?.createdAt ?? new Date(0);

async function bankRefuses(operator: CurrentUser, dealId: string, type: MoneyTransactionType) {
  const op = await db.moneyTransaction.findFirstOrThrow({ where: { dealId, type, status: "PENDING" } });
  await failManualOperation(operator, { transactionId: op.id, reason: REASON }, onMoneySettled);
}

describe("оферта готова", () => {
  it.each([
    ["мастер принял цену покупателя", "executor"],
    ["покупатель принял цену мастера", "client"],
  ] as const)("%s — другой стороне говорят, что с её ценой согласились", async (_, who) => {
    const seeded = await makeDeal();
    const request = await db.request.create({ data: { clientId: seeded.client.id, mode: "TENDER", status: "CONTRACTING" } });
    const offer = await db.offer.create({
      data: { requestId: request.id, executorId: seeded.executor.executor.id, priceTiyn: PRICE, durationDays: 30, warrantyMonths: 12, measurementTerms: "FREE", status: "ACCEPTED" },
    });
    const { dealId } = await transaction((tx) => createDeal(tx, { requestId: request.id, offerId: offer.id, priceTiyn: PRICE, title: "Кухня", actor: actorOf(seeded[who]) }));
    const order = await orderOf(dealId);
    const { offerReady, priceAgreed } = ru.deal.notify;
    const notice = (userId: string) => db.notification.findFirstOrThrow({ where: { userId, link: `/deals/${dealId}` }, select: { title: true, body: true } });
    const agreed = formatTiyn(PRICE);
    const plain = { title: offerReady.title, body: offerReady.body(order) };
    expect(await notice(seeded.client.id)).toEqual(who === "executor" ? priceAgreed.CLIENT(order, agreed) : plain);
    expect(await notice(seeded.executor.id)).toEqual(who === "client" ? priceAgreed.EXECUTOR(order, agreed) : plain);
  });
});

describe("запрос «как перевести» (ручной провайдер)", () => {
  it("два параллельных нажатия — одна операция и по одному уведомлению каждому оператору, без SMS", async () => {
    const operators = [await makeOperator(), await makeOperator()];
    const f = await dealAt("SIGNED", { provider: "manual" });
    await Promise.all([payForDeal(f.client, { dealId: f.dealId }), payForDeal(f.client, { dealId: f.dealId })]);
    await payForDeal(f.client, { dealId: f.dealId });

    expect(await db.moneyTransaction.count({ where: { dealId: f.dealId, type: "HOLD" } })).toBe(1);
    const t = ru.deal.notify.operators.paymentRequested;
    const expected = { kind: "deal.payment.requested", title: t.title, body: t.body(await orderOf(f.dealId), formatTiyn(money.buyerTotalTiyn)), link: `/operator/deals/${f.dealId}` };
    for (const operator of operators) expect(await noticesOf(operator.id)).toEqual([expected]);
    expect(SMS_KINDS.has("deal.payment.requested")).toBe(false);
    expect(await db.notification.count({ where: { kind: "deal.payment.requested", userId: { in: [f.client.id, f.executor.id] } } })).toBe(0);
  });

  it("оплата через провайдера — операторам не пишут", async () => {
    const operator = await makeOperator();
    await dealAt("PAID_HOLD");
    expect(await noticesOf(operator.id)).toEqual([]);
  });

  it("запрос снят оператором: сторонам — «снят», а не «оплата не прошла»; новый запрос — новое уведомление операторам", async () => {
    const operator = await makeOperator();
    const f = await dealAt("SIGNED", { provider: "manual" });
    await payForDeal(f.client, { dealId: f.dealId });
    await bankRefuses(operator, f.dealId, "HOLD");
    const order = await orderOf(f.dealId);
    expect((await noticesOf(f.client.id)).at(-1)).toMatchObject(n.HOLD.WITHDRAWN.CLIENT(order));
    expect((await noticesOf(f.executor.id)).at(-1)).toMatchObject(n.HOLD.WITHDRAWN.EXECUTOR(order));
    await payForDeal(f.client, { dealId: f.dealId });
    expect(await db.notification.count({ where: { userId: operator.id, kind: "deal.payment.requested" } })).toBe(2);
  });
});

describe("отказ банка: операция → кому", () => {
  /** Уведомления стороны и оператора после отказа; оператор — один на тест. */
  async function refuse(type: MoneyTransactionType) {
    const operator = await makeOperator();
    const f = await dealAt("READY", { provider: "manual" });
    await signAct(f.dealId);
    if (type !== "RELEASE") await confirmPending(f.dealId, "RELEASE");
    const since = await lastAt();
    await bankRefuses(operator, f.dealId, type);
    return { client: await noticesOf(f.client.id, since), executor: await noticesOf(f.executor.id, since), operator: await noticesOf(operator.id, since), order: await orderOf(f.dealId), dealId: f.dealId };
  }

  const toOperators = (order: string, dealId: string, type: MoneyTransactionType, amountTiyn: bigint) => [
    {
      kind: `money.${type.toLowerCase()}.failed`,
      title: n.operators.failed.title,
      body: n.operators.failed.body(order, formatTiyn(amountTiyn), ru.app.operatorDeals.moneyTypes[type], REASON),
      link: `/operator/deals/${dealId}`,
    },
  ];

  it("раскрытие: сторонам — одно уведомление об оплате, хотя части отклонены вместе с ним; причины в нём нет", async () => {
    const r = await refuse("RELEASE");
    expect(r.client).toEqual([expect.objectContaining(n.payoutFailed.CLIENT(r.order))]);
    expect(r.executor).toEqual([expect.objectContaining(n.payoutFailed.EXECUTOR(r.order))]);
    expect(JSON.stringify([r.client, r.executor])).not.toContain(REASON);
    expect(r.operator).toEqual(toOperators(r.order, r.dealId, "RELEASE", money.payoutTiyn + money.platformIncomeTiyn));
  });

  it("выплата мастеру — те же слова сторонам, операторам — операция, сумма и причина", async () => {
    const r = await refuse("SPLIT_MASTER");
    expect(r.client).toEqual([expect.objectContaining(n.payoutFailed.CLIENT(r.order))]);
    expect(r.executor).toEqual([expect.objectContaining(n.payoutFailed.EXECUTOR(r.order))]);
    expect(r.operator).toEqual(toOperators(r.order, r.dealId, "SPLIT_MASTER", money.payoutTiyn));
  });

  it("доход платформы — только операторам", async () => {
    const r = await refuse("SPLIT_PLATFORM");
    expect([r.client, r.executor]).toEqual([[], []]);
    expect(r.operator).toEqual(toOperators(r.order, r.dealId, "SPLIT_PLATFORM", money.platformIncomeTiyn));
  });

  it("оплата — операторам тоже", async () => {
    const operator = await makeOperator();
    const f = await dealAt("SIGNED", { provider: "manual" });
    await payForDeal(f.client, { dealId: f.dealId });
    const since = await lastAt();
    await bankRefuses(operator, f.dealId, "HOLD");
    expect(await noticesOf(operator.id, since)).toEqual(toOperators(await orderOf(f.dealId), f.dealId, "HOLD", money.buyerTotalTiyn));
  });

  it("возврат", async () => {
    const operator = await makeOperator();
    const f = await dealAt("PAID_HOLD", { provider: "manual" });
    const { disputeId } = await openDispute(f.client, { dealId: f.dealId, reason: "OTHER", description: "Мастер не выходит на связь" });
    await resolveDispute(operator, { disputeId, outcome: "FULL_REFUND", rationale: "Работы не начаты" });
    const since = await lastAt();
    await bankRefuses(operator, f.dealId, "REFUND");
    const order = await orderOf(f.dealId);
    expect(await noticesOf(f.client.id, since)).toEqual([expect.objectContaining(n.refundFailed.CLIENT(order))]);
    expect(await noticesOf(f.executor.id, since)).toEqual([expect.objectContaining(n.refundFailed.EXECUTOR(order))]);
    expect(await noticesOf(operator.id, since)).toEqual(toOperators(order, f.dealId, "REFUND", money.buyerTotalTiyn));
  });
});

describe("решение спора: сколько уведомлений получает каждая сторона", () => {
  const share = 40_000_00n;
  it.each([
    ["CONTINUE", undefined, ["dispute.resolved", "money.unfreeze.succeeded"]],
    ["FULL_REFUND", undefined, ["dispute.resolved", "money.refund.succeeded"]],
    ["PARTIAL_SPLIT", share, ["deal.completed", "dispute.resolved", "money.refund.succeeded", "money.split_master.succeeded"]],
  ] satisfies [DisputeOutcome, bigint | undefined, string[]][])("%s", async (outcome, masterShareTiyn, kinds) => {
    const f = await dealAt("IN_PROGRESS");
    const { disputeId } = await openDispute(f.client, { dealId: f.dealId, reason: "QUALITY", description: "Фасады с царапинами" });
    const since = await lastAt();
    await resolveDispute(await makeOperator(), { disputeId, outcome, masterShareTiyn, rationale: "Решение по фото и оферте" });
    for (const user of [f.client, f.executor]) {
      const notices = await noticesOf(user.id, since);
      expect(notices.map((x) => x.kind).sort()).toEqual(kinds);
      // «Оператор принял решение» ведёт сразу к решению и его объяснению, а не на карточку, где их ещё искать.
      expect(notices.find((x) => x.kind === "dispute.resolved")?.link).toBe(`/deals/${f.dealId}/dispute`);
    }
    // Приостановка снята в журнале при любом решении.
    expect(await db.moneyTransaction.count({ where: { dealId: f.dealId, type: "UNFREEZE" } })).toBe(1);
  });

  it("полный возврат: сумма — только покупателю, как и в истории денег", async () => {
    const f = await dealAt("IN_PROGRESS");
    const { disputeId } = await openDispute(f.client, { dealId: f.dealId, reason: "QUALITY", description: "Фасады с царапинами" });
    await resolveDispute(await makeOperator(), { disputeId, outcome: "FULL_REFUND", rationale: "Решение по фото и оферте" });
    const order = await orderOf(f.dealId);
    const refund = async (userId: string) => (await noticesOf(userId)).find((x) => x.kind === "money.refund.succeeded");
    expect(await refund(f.client.id)).toMatchObject(n.REFUND.CLIENT(order, formatTiyn(money.buyerTotalTiyn)));
    expect(await refund(f.executor.id)).toMatchObject({ body: `${order}: банк вернул деньги покупателю.` });
  });

  it("покупателю не говорят, сколько получил мастер; мастеру — говорят", async () => {
    const f = await dealAt("IN_PROGRESS");
    const { disputeId } = await openDispute(f.client, { dealId: f.dealId, reason: "QUALITY", description: "Фасады с царапинами" });
    await resolveDispute(await makeOperator(), { disputeId, outcome: "PARTIAL_SPLIT", masterShareTiyn: share, rationale: "Решение по фото и оферте" });
    const paid = formatTiyn(computeSplit(PRICE, share).masterTiyn);
    const bodies = async (userId: string) => (await noticesOf(userId)).map((x) => x.body).join("\n");
    expect(await bodies(f.client.id)).not.toContain(paid);
    expect(await bodies(f.executor.id)).toContain(paid);
  });
});
