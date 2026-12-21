import { describe, expect, it } from "vitest";
import type { MoneyTransactionStatus, MoneyTransactionType } from "@/generated/prisma/enums";
import { db } from "@/platform/db";
import { makeDeal } from "../../../test/factories/deal";
import { settledMoneyEvents } from "./events";

/**
 * События журнала денег для «Готово» (спека 2026-12-15, R11): только проведённые операции с временем итога, окно по времени,
 * сторона — по сделке. Операции пишутся в журнал напрямую: проверяется чтение, а не путь денег.
 */

let n = 0;
async function op(dealId: string, type: MoneyTransactionType, status: MoneyTransactionStatus, settledAt: Date | null) {
  n += 1;
  await db.moneyTransaction.create({
    data: { dealId, type, status, settledAt, amountTiyn: 100n, idempotencyKey: `events-test:${n}`, provider: "MOCK", isTest: true },
  });
}

const at = (day: number) => new Date(Date.UTC(2026, 11, day, 10));
const ALL = ["HOLD", "REFUND", "SPLIT_MASTER"] as const;

describe("settledMoneyEvents", () => {
  it("проведённый HOLD с временем итога — событие; ждущий и неудачный — нет", async () => {
    const f = await makeDeal();
    await op(f.dealId, "HOLD", "PENDING", null);
    await op(f.dealId, "HOLD", "FAILED", at(2));
    await op(f.dealId, "HOLD", "SUCCEEDED", at(3));

    expect(await settledMoneyEvents({ clientId: f.client.id }, { since: null, types: ["HOLD"] })).toEqual([{ dealId: f.dealId, type: "HOLD", settledAt: at(3) }]);
  });

  it("REFUND и SPLIT_MASTER — со своим типом; прочие операции журнала и не запрошенные типы не попадают", async () => {
    const f = await makeDeal();
    await op(f.dealId, "HOLD", "SUCCEEDED", at(1));
    await op(f.dealId, "SPLIT_MASTER", "SUCCEEDED", at(4));
    await op(f.dealId, "SPLIT_PLATFORM", "SUCCEEDED", at(4));
    await op(f.dealId, "RELEASE", "SUCCEEDED", at(4));
    await op(f.dealId, "REFUND", "SUCCEEDED", at(5));

    expect(await settledMoneyEvents({ executorId: f.executor.executor.id }, { since: null, types: ALL })).toEqual([
      { dealId: f.dealId, type: "HOLD", settledAt: at(1) },
      { dealId: f.dealId, type: "SPLIT_MASTER", settledAt: at(4) },
      { dealId: f.dealId, type: "REFUND", settledAt: at(5) },
    ]);
    expect(await settledMoneyEvents({ executorId: f.executor.executor.id }, { since: null, types: ["SPLIT_MASTER"] })).toEqual([
      { dealId: f.dealId, type: "SPLIT_MASTER", settledAt: at(4) },
    ]);
    expect(await settledMoneyEvents({ executorId: f.executor.executor.id }, { since: null, types: [] })).toEqual([]);
  });

  it("чужая сделка не попадает — ни покупателю, ни мастеру", async () => {
    const mine = await makeDeal();
    const sameExecutor = await makeDeal({ executor: mine.executor });
    const foreign = await makeDeal();
    for (const f of [mine, sameExecutor, foreign]) await op(f.dealId, "HOLD", "SUCCEEDED", at(2));

    const deals = async (party: { clientId: string } | { executorId: string }) =>
      (await settledMoneyEvents(party, { since: null, types: ["HOLD"] })).map((e) => e.dealId).sort();
    expect(await deals({ clientId: mine.client.id })).toEqual([mine.dealId]);
    expect(await deals({ executorId: mine.executor.executor.id })).toEqual([mine.dealId, sameExecutor.dealId].sort());
    // id пользователя мастера — не id его профиля: по нему сделок мастера нет.
    expect(await deals({ executorId: mine.executor.id })).toEqual([]);
    expect(await deals({ clientId: mine.executor.id })).toEqual([]);
  });

  it("since — строго позже; dealId — только эта сделка", async () => {
    const a = await makeDeal();
    const b = await makeDeal({ client: a.client });
    await op(a.dealId, "HOLD", "SUCCEEDED", at(2));
    await op(b.dealId, "HOLD", "SUCCEEDED", at(4));
    const party = { clientId: a.client.id };

    expect((await settledMoneyEvents(party, { since: at(2), types: ["HOLD"] })).map((e) => e.dealId)).toEqual([b.dealId]);
    expect((await settledMoneyEvents(party, { since: at(1), types: ["HOLD"] })).map((e) => e.dealId)).toEqual([a.dealId, b.dealId]);
    expect((await settledMoneyEvents(party, { since: at(4), types: ["HOLD"] })).map((e) => e.dealId)).toEqual([]);
    expect((await settledMoneyEvents(party, { since: null, dealId: a.dealId, types: ["HOLD"] })).map((e) => e.dealId)).toEqual([a.dealId]);
  });

  it("порядок — по времени итога по возрастанию, не по записи; limit берёт самые ранние", async () => {
    const a = await makeDeal();
    const b = await makeDeal({ executor: a.executor });
    const c = await makeDeal({ executor: a.executor });
    await op(c.dealId, "SPLIT_MASTER", "SUCCEEDED", at(9));
    await op(a.dealId, "SPLIT_MASTER", "SUCCEEDED", at(3));
    await op(b.dealId, "SPLIT_MASTER", "SUCCEEDED", at(6));
    const party = { executorId: a.executor.executor.id };

    expect((await settledMoneyEvents(party, { since: null, types: ["SPLIT_MASTER"] })).map((e) => e.dealId)).toEqual([a.dealId, b.dealId, c.dealId]);
    expect((await settledMoneyEvents(party, { since: null, types: ["SPLIT_MASTER"], limit: 1 })).map((e) => e.dealId)).toEqual([a.dealId]);
  });
});
