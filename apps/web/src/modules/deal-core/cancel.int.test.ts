import { describe, expect, it } from "vitest";
import { makeOperator } from "../../../test/factories";
import { dealAt, dealOf, journalOf, makeDeal, PRICE } from "../../../test/factories/deal";
import { computeDealMoney, moneyView } from "@/modules/payments";
import { db } from "@/platform/db";
import { cancelDeal, getDealView, openDispute, payForDeal, resolveDispute, startWork } from "./index";

const money = computeDealMoney(PRICE);

describe("отмена до оплаты (CREATED)", () => {
  it.each(["client", "executor"] as const)("%s отменяет — CANCELLED, заявка отменена в той же транзакции, вторая сторона уведомлена", async (who) => {
    const f = await makeDeal();
    const result = await cancelDeal(f[who], { dealId: f.dealId, reason: "Передумал" });
    expect(result).toEqual({ status: "CANCELLED" });
    expect((await db.request.findUniqueOrThrow({ where: { id: f.requestId } })).status).toBe("CANCELLED");
    expect(await dealOf(f.dealId)).toMatchObject({ status: "CANCELLED" });
    expect(await journalOf(f.dealId)).toEqual([]);
    const other = who === "client" ? f.executor : f.client;
    expect(await db.notification.count({ where: { userId: other.id, kind: "deal.cancelled" } })).toBe(1);
  });

  it("неподписанная оферта снимается с подписи вместе с отменой, заключённая остаётся документом", async () => {
    const contractOf = async (dealId: string) => (await db.document.findFirstOrThrow({ where: { dealId, kind: "CONTRACT" } })).status;
    const draft = await makeDeal();
    await cancelDeal(draft.executor, { dealId: draft.dealId });
    expect(await contractOf(draft.dealId)).toBe("SUPERSEDED");
    expect(await getDealView(draft.client, draft.dealId)).toMatchObject({ status: "CANCELLED", contract: null });

    const signed = await dealAt("SIGNED");
    await cancelDeal(signed.client, { dealId: signed.dealId });
    expect(await contractOf(signed.dealId)).toBe("SIGNED");
  });

  it("пока оплата в банке (manual PENDING) — отменить нельзя", async () => {
    const f = await dealAt("SIGNED", { provider: "manual" });
    await payForDeal(f.client, { dealId: f.dealId });
    await expect(cancelDeal(f.client, { dealId: f.dealId })).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("отмена после оплаты (PAID_HOLD)", () => {
  it("покупатель: REFUND всего оплаченного → REFUNDED, деньги вернулись", async () => {
    const f = await dealAt("PAID_HOLD");
    expect(await cancelDeal(f.client, { dealId: f.dealId })).toEqual({ status: "REFUND_REQUESTED" });
    expect(await dealOf(f.dealId)).toMatchObject({ status: "REFUNDED" });
    const refund = (await journalOf(f.dealId)).find((t) => t.type === "REFUND");
    expect(refund).toMatchObject({ amountTiyn: money.buyerTotalTiyn, status: "SUCCEEDED", idempotencyKey: `refund:${f.dealId}` });
    expect(await moneyView(f.dealId)).toMatchObject({ kind: "refunded", amountTiyn: money.buyerTotalTiyn, settled: true, bankBalanceTiyn: 0n });
  });

  it("manual: пока возврат в банке — мастер не может начать, спор не открыть, сделка ещё PAID_HOLD", async () => {
    const f = await dealAt("PAID_HOLD", { provider: "manual" });
    await cancelDeal(f.client, { dealId: f.dealId });
    expect(await dealOf(f.dealId)).toMatchObject({ status: "PAID_HOLD" });
    await expect(startWork(f.executor, { dealId: f.dealId })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(openDispute(f.executor, { dealId: f.dealId, reason: "OTHER", description: "Покупатель пропал после оплаты" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await moneyView(f.dealId)).toMatchObject({ kind: "refunded", settled: false });
  });

  it("мастер отменить не может — FORBIDDEN; двойная отмена — один REFUND", async () => {
    const f = await dealAt("PAID_HOLD", { provider: "manual" });
    await expect(cancelDeal(f.executor, { dealId: f.dealId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const results = await Promise.allSettled([cancelDeal(f.client, { dealId: f.dealId }), cancelDeal(f.client, { dealId: f.dealId })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.moneyTransaction.count({ where: { dealId: f.dealId, type: "REFUND" } })).toBe(1);
  });
});

describe("разные действия наперегонки (PAID_HOLD, manual): проходит ровно одно", () => {
  const DISPUTE = { reason: "OTHER", description: "Покупатель пропал после оплаты" } as const;
  const refunds = (dealId: string) => db.moneyTransaction.count({ where: { dealId, type: "REFUND" } });

  it("отмена и начало работ: или возврат, или работа — не вместе", async () => {
    const f = await dealAt("PAID_HOLD", { provider: "manual" });
    const [cancel, start] = await Promise.allSettled([cancelDeal(f.client, { dealId: f.dealId }), startWork(f.executor, { dealId: f.dealId })]);
    expect([cancel.status, start.status].sort()).toEqual(["fulfilled", "rejected"]);
    const refused = cancel.status === "rejected" ? cancel : start;
    expect(refused).toMatchObject({ reason: { code: "CONFLICT" } });
    if (cancel.status === "fulfilled") {
      expect(await dealOf(f.dealId)).toMatchObject({ status: "PAID_HOLD", startedAt: null });
      expect(await refunds(f.dealId)).toBe(1);
    } else {
      expect(await dealOf(f.dealId)).toMatchObject({ status: "IN_PROGRESS" });
      expect(await refunds(f.dealId)).toBe(0);
    }
  });

  it("отмена и спор: возврат и открытый спор вместе не бывают", async () => {
    const f = await dealAt("PAID_HOLD", { provider: "manual" });
    const [cancel, dispute] = await Promise.allSettled([cancelDeal(f.client, { dealId: f.dealId }), openDispute(f.executor, { dealId: f.dealId, ...DISPUTE })]);
    expect([cancel.status, dispute.status].sort()).toEqual(["fulfilled", "rejected"]);
    const refused = cancel.status === "rejected" ? cancel : dispute;
    expect(refused).toMatchObject({ reason: { code: "CONFLICT" } });
    const open = await db.dispute.count({ where: { dealId: f.dealId, status: "OPEN" } });
    expect([await refunds(f.dealId), open]).toEqual(cancel.status === "fulfilled" ? [1, 0] : [0, 1]);
  });

  it("возврат по решению спора и попытка отмены — один REFUND", async () => {
    const f = await dealAt("PAID_HOLD", { provider: "manual" });
    const { disputeId } = await openDispute(f.executor, { dealId: f.dealId, ...DISPUTE });
    await resolveDispute(await makeOperator(), { disputeId, outcome: "FULL_REFUND", rationale: "Работы не начаты" });
    await expect(cancelDeal(f.client, { dealId: f.dealId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await refunds(f.dealId)).toBe(1);
  });
});

describe("после начала работ — только через спор", () => {
  it.each(["IN_PROGRESS", "READY"] as const)("%s: отмена — CONFLICT, денег не трогаем", async (step) => {
    const f = await dealAt(step);
    await expect(cancelDeal(f.client, { dealId: f.dealId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await journalOf(f.dealId)).map((t) => t.type)).toEqual(["HOLD"]);
  });
});
