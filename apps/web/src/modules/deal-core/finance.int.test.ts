import { describe, expect, it } from "vitest";
import { dealAt, PRICE, signAct } from "../../../test/factories/deal";
import { makeClient } from "../../../test/factories";
import { computeDealMoney } from "@/modules/payments";
import { db } from "@/platform/db";
import { getExecutorFinance, monthOf, openDispute, processDealMoney } from "./index";

const money = computeDealMoney(PRICE);

describe("финансы мастера — из журнала", () => {
  it("получено — подтверждённые SPLIT_MASTER по месяцам; зарезервировано — оплаченные без выплаты", async () => {
    const done = await dealAt("READY");
    await signAct(done.dealId);
    await processDealMoney(done.dealId);
    const reserved = await dealAt("IN_PROGRESS", { executor: done.executor });
    await dealAt("SIGNED", { executor: done.executor }); // без оплаты — не считается

    const finance = await getExecutorFinance(done.executor);
    expect(finance.receivedTiyn).toBe(money.payoutTiyn);
    expect(finance.reservedTiyn).toBe(money.payoutTiyn);
    const paidAt = (await db.moneyTransaction.findFirstOrThrow({ where: { dealId: done.dealId, type: "SPLIT_MASTER" } })).settledAt!;
    expect(finance.months).toEqual([{ month: monthOf(paidAt), receivedTiyn: money.payoutTiyn, deals: 1 }]);
    expect(finance.rows.map((r) => [r.dealId, r.state]).sort()).toEqual([
      [done.dealId, "received"],
      [reserved.dealId, "reserved"],
    ].sort());
  });

  it("открытый спор: деньги — «в споре», а не «до приёмки»; сумма карточек прежняя", async () => {
    const quiet = await dealAt("IN_PROGRESS");
    const disputed = await dealAt("IN_PROGRESS", { executor: quiet.executor });
    const before = await getExecutorFinance(quiet.executor);
    expect([before.reservedTiyn, before.disputedTiyn]).toEqual([2n * money.payoutTiyn, 0n]);

    await openDispute(disputed.client, { dealId: disputed.dealId, reason: "OTHER", description: "Фасады другого цвета, чем в оферте" });

    const after = await getExecutorFinance(quiet.executor);
    expect([after.reservedTiyn, after.disputedTiyn, after.receivedTiyn]).toEqual([money.payoutTiyn, money.payoutTiyn, 0n]);
    expect(after.rows.map((r) => [r.dealId, r.state]).sort()).toEqual(
      [
        [quiet.dealId, "reserved"],
        [disputed.dealId, "disputed"],
      ].sort(),
    );
  });

  it("месяц — по времени Казахстана (UTC+5); только для мастера", async () => {
    expect(monthOf(new Date("2026-10-31T19:30:00Z"))).toBe("2026-11");
    expect(monthOf(new Date("2026-10-31T18:59:59Z"))).toBe("2026-10");
    await expect(getExecutorFinance(await makeClient())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
