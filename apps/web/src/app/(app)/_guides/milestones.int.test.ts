import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MoneyTransactionType } from "@/generated/prisma/enums";
import { buyerGuides } from "@/i18n/ru/app/buyer-guides";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import { acceptedDeals } from "@/modules/deal-core";
import { guideState, type GuideKey } from "@/modules/guides";
import { settledMoneyEvents } from "@/modules/payments";
import { db } from "@/platform/db";
import { makeDeal } from "../../../../test/factories/deal";
import { pendingMilestones } from "./milestones";

/**
 * «Готово» экрана (спека 2026-12-15, §4.5, R11): только за события после первой отметки человека, время — из журнала
 * денег (`settledAt`) и `Deal.acceptedAt`, статус сделки не читается. Операции пишутся в журнал напрямую: проверяется
 * выбор «Готово», а не путь денег.
 */

vi.mock("@/modules/payments", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/modules/payments")>();
  return { ...mod, settledMoneyEvents: vi.fn(mod.settledMoneyEvents) };
});
vi.mock("@/modules/deal-core", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/modules/deal-core")>();
  return { ...mod, acceptedDeals: vi.fn(mod.acceptedDeals) };
});

const money = vi.mocked(settledMoneyEvents);
const accepted = vi.mocked(acceptedDeals);
/** Чтения журнала денег и сделок не было. */
const noReads = () => {
  expect(money).not.toHaveBeenCalled();
  expect(accepted).not.toHaveBeenCalled();
};

beforeEach(() => {
  money.mockClear();
  accepted.mockClear();
});

let n = 0;
async function op(dealId: string, type: MoneyTransactionType, settledAt: Date) {
  n += 1;
  await db.moneyTransaction.create({
    data: { dealId, type, status: "SUCCEEDED", settledAt, amountTiyn: 100n, idempotencyKey: `milestones-test:${n}`, provider: "MOCK", isTest: true },
  });
}

const at = (day: number) => new Date(Date.UTC(2026, 11, day, 10));

/** Отметки человека с заданным временем: первая отметка задаёт `firstAt`. */
async function mark(userId: string, keys: string[], createdAt: Date) {
  await db.guideMark.createMany({ data: keys.map((key) => ({ userId, key, createdAt })) });
}

const keys = (list: { key: GuideKey }[]) => list.map((m) => m.key);

describe("pendingMilestones: покупатель", () => {
  it("нет ни одной отметки → [] без чтений журнала", async () => {
    const f = await makeDeal();
    await op(f.dealId, "HOLD", at(6));
    const state = await guideState(f.client.id);
    expect(state.firstAt).toBeNull();
    expect(await pendingMilestones(f.client, state, { role: "CLIENT" })).toEqual([]);
    noReads();
  });

  it("HOLD после первой отметки → milestone:paid:<id> с текстами зоны покупателя; до неё → нет", async () => {
    const late = await makeDeal();
    const early = await makeDeal({ client: late.client });
    await mark(late.client.id, ["intro:CLIENT"], at(5));
    await op(early.dealId, "HOLD", at(4));
    await op(late.dealId, "HOLD", at(6));
    const list = await pendingMilestones(late.client, await guideState(late.client.id), { role: "CLIENT" });
    expect(list).toEqual([{ key: `milestone:paid:${late.dealId}`, ...buyerGuides.milestones.paid }]);
  });

  it("REFUND по сделке (в любое время) → нет paid; у другой сделки без возврата paid остаётся", async () => {
    const refunded = await makeDeal();
    const kept = await makeDeal({ client: refunded.client });
    await mark(refunded.client.id, ["intro:CLIENT"], at(5));
    await op(refunded.dealId, "HOLD", at(6));
    await op(refunded.dealId, "REFUND", at(7));
    await op(kept.dealId, "HOLD", at(6));
    const list = await pendingMilestones(refunded.client, await guideState(refunded.client.id), { role: "CLIENT" });
    expect(keys(list)).toEqual([`milestone:paid:${kept.dealId}`]);
  });

  it("acceptedAt после первой отметки → milestone:accepted:<id>; до неё → нет; порядок — по времени события", async () => {
    const f = await makeDeal();
    const g = await makeDeal({ client: f.client });
    const old = await makeDeal({ client: f.client });
    await mark(f.client.id, ["intro:CLIENT"], at(5));
    await op(f.dealId, "HOLD", at(6));
    await db.deal.update({ where: { id: f.dealId }, data: { acceptedAt: at(7) } });
    await op(g.dealId, "HOLD", at(8));
    await db.deal.update({ where: { id: old.dealId }, data: { acceptedAt: at(3) } });
    const list = await pendingMilestones(f.client, await guideState(f.client.id), { role: "CLIENT" });
    expect(list).toEqual([
      { key: `milestone:accepted:${f.dealId}`, ...buyerGuides.milestones.accepted },
      { key: `milestone:paid:${g.dealId}`, ...buyerGuides.milestones.paid },
    ]);
  });

  it("HOLD и приёмка после первой отметки → только accepted: «Деньги в банке под защитой» по принятой сделке — неправда (I3)", async () => {
    const f = await makeDeal();
    await mark(f.client.id, ["intro:CLIENT"], at(5));
    await op(f.dealId, "HOLD", at(6));
    await db.deal.update({ where: { id: f.dealId }, data: { acceptedAt: at(8) } });
    const state = await guideState(f.client.id);
    expect(keys(await pendingMilestones(f.client, state, { role: "CLIENT" }))).toEqual([`milestone:accepted:${f.dealId}`]);
    expect(keys(await pendingMilestones(f.client, state, { role: "CLIENT", dealId: f.dealId }))).toEqual([`milestone:accepted:${f.dealId}`]);
  });

  it("мастер уже начал или открыт спор → нет paid: «Мастер начнёт работу» было бы неправдой; решённый спор не мешает", async () => {
    const waiting = await makeDeal();
    const started = await makeDeal({ client: waiting.client });
    const disputed = await makeDeal({ client: waiting.client });
    const resolved = await makeDeal({ client: waiting.client });
    await mark(waiting.client.id, ["intro:CLIENT"], at(5));
    for (const f of [waiting, started, disputed, resolved]) await op(f.dealId, "HOLD", at(6));
    await db.deal.update({ where: { id: started.dealId }, data: { startedAt: at(7) } });
    const dispute = { openedById: waiting.client.id, openedInStatus: "PAID_HOLD", reason: "OTHER", description: "Мастер не отвечает" } as const;
    await db.dispute.create({ data: { ...dispute, dealId: disputed.dealId } });
    await db.dispute.create({ data: { ...dispute, dealId: resolved.dealId, status: "RESOLVED", resolvedAt: at(8) } });
    const state = await guideState(waiting.client.id);
    expect(keys(await pendingMilestones(waiting.client, state, { role: "CLIENT" })).sort()).toEqual(
      [`milestone:paid:${waiting.dealId}`, `milestone:paid:${resolved.dealId}`].sort(),
    );
    expect(await pendingMilestones(waiting.client, state, { role: "CLIENT", dealId: disputed.dealId })).toEqual([]);
  });

  it("уже стоит milestone:paid:<id> → не повторяется", async () => {
    const f = await makeDeal();
    await mark(f.client.id, ["intro:CLIENT"], at(5));
    await mark(f.client.id, [`milestone:paid:${f.dealId}`], at(7));
    await op(f.dealId, "HOLD", at(6));
    expect(await pendingMilestones(f.client, await guideState(f.client.id), { role: "CLIENT" })).toEqual([]);
  });

  it("guides:off → [] без чтений журнала", async () => {
    const f = await makeDeal();
    await mark(f.client.id, ["guides:off"], at(5));
    await op(f.dealId, "HOLD", at(6));
    expect(await pendingMilestones(f.client, await guideState(f.client.id), { role: "CLIENT" })).toEqual([]);
    noReads();
  });

  it("dealId ограничивает одной сделкой", async () => {
    const a = await makeDeal();
    const b = await makeDeal({ client: a.client });
    await mark(a.client.id, ["intro:CLIENT"], at(5));
    await op(a.dealId, "HOLD", at(6));
    await op(b.dealId, "HOLD", at(6));
    await db.deal.update({ where: { id: b.dealId }, data: { acceptedAt: at(8) } });
    const state = await guideState(a.client.id);
    expect(keys(await pendingMilestones(a.client, state, { role: "CLIENT", dealId: a.dealId }))).toEqual([`milestone:paid:${a.dealId}`]);
    expect(keys(await pendingMilestones(a.client, state, { role: "CLIENT", dealId: b.dealId }))).toEqual([`milestone:accepted:${b.dealId}`]);
  });

  it("чужая сделка не даёт «Готово»", async () => {
    const mine = await makeDeal();
    const foreign = await makeDeal();
    await mark(mine.client.id, ["intro:CLIENT"], at(5));
    await op(foreign.dealId, "HOLD", at(6));
    await db.deal.update({ where: { id: foreign.dealId }, data: { acceptedAt: at(8) } });
    expect(await pendingMilestones(mine.client, await guideState(mine.client.id), { role: "CLIENT" })).toEqual([]);
  });
});

describe("pendingMilestones: мастер", () => {
  it("первая SPLIT_MASTER после первой отметки → один milestone:first-payout:<id> на все сделки, с текстами зоны мастера", async () => {
    const a = await makeDeal();
    const b = await makeDeal({ executor: a.executor });
    await mark(a.executor.id, ["intro:EXECUTOR"], at(5));
    await op(a.dealId, "SPLIT_MASTER", at(6));
    await op(b.dealId, "SPLIT_MASTER", at(7));
    const list = await pendingMilestones(a.executor, await guideState(a.executor.id), { role: "EXECUTOR" });
    expect(list).toEqual([{ key: `milestone:first-payout:${a.dealId}`, ...masterGuides.milestones.firstPayout }]);
  });

  it("первая оплата была до первой отметки, вторая после → [] (никогда)", async () => {
    const a = await makeDeal();
    const b = await makeDeal({ executor: a.executor });
    await op(a.dealId, "SPLIT_MASTER", at(4));
    await mark(a.executor.id, ["intro:EXECUTOR"], at(5));
    await op(b.dealId, "SPLIT_MASTER", at(6));
    expect(await pendingMilestones(a.executor, await guideState(a.executor.id), { role: "EXECUTOR" })).toEqual([]);
  });

  it("уже есть отметка milestone:first-payout:* (любой сделки) → [] без чтения журнала", async () => {
    const a = await makeDeal();
    await mark(a.executor.id, ["intro:EXECUTOR"], at(5));
    await mark(a.executor.id, ["milestone:first-payout:other1"], at(9));
    await op(a.dealId, "SPLIT_MASTER", at(6));
    expect(await pendingMilestones(a.executor, await guideState(a.executor.id), { role: "EXECUTOR" })).toEqual([]);
    noReads();
  });

  it("dealId: первая оплата по другой сделке на этой сделке не показывается", async () => {
    const a = await makeDeal();
    const b = await makeDeal({ executor: a.executor });
    await mark(a.executor.id, ["intro:EXECUTOR"], at(5));
    await op(a.dealId, "SPLIT_MASTER", at(6));
    const state = await guideState(a.executor.id);
    expect(await pendingMilestones(a.executor, state, { role: "EXECUTOR", dealId: b.dealId })).toEqual([]);
    expect(keys(await pendingMilestones(a.executor, state, { role: "EXECUTOR", dealId: a.dealId }))).toEqual([`milestone:first-payout:${a.dealId}`]);
  });

  it("profile-ready: profileReady и progress:profile-partial, без milestone:profile-ready", async () => {
    const f = await makeDeal();
    const master = f.executor;
    await mark(master.id, ["progress:profile-partial"], at(5));
    const state = await guideState(master.id);
    expect(await pendingMilestones(master, state, { role: "EXECUTOR", profileReady: true })).toEqual([
      { key: "milestone:profile-ready", ...masterGuides.milestones.profileReady },
    ]);
    expect(await pendingMilestones(master, state, { role: "EXECUTOR", profileReady: false })).toEqual([]);
    expect(await pendingMilestones(master, state, { role: "EXECUTOR" })).toEqual([]);
  });

  it("profile-ready: без progress:profile-partial (профиль был готов раньше) или с milestone:profile-ready → нет", async () => {
    const f = await makeDeal();
    const master = f.executor;
    await mark(master.id, ["intro:EXECUTOR"], at(5));
    expect(await pendingMilestones(master, await guideState(master.id), { role: "EXECUTOR", profileReady: true })).toEqual([]);
    await mark(master.id, ["progress:profile-partial", "milestone:profile-ready"], at(6));
    expect(await pendingMilestones(master, await guideState(master.id), { role: "EXECUTOR", profileReady: true })).toEqual([]);
  });

  it("главная мастера: «Первая оплата за работу» и «Профиль готов» — из одного вызова; guides:off → ни того, ни другого", async () => {
    const f = await makeDeal();
    const master = f.executor;
    await mark(master.id, ["intro:EXECUTOR", "progress:profile-partial"], at(5));
    await op(f.dealId, "SPLIT_MASTER", at(6));
    expect(keys(await pendingMilestones(master, await guideState(master.id), { role: "EXECUTOR", profileReady: true }))).toEqual([
      `milestone:first-payout:${f.dealId}`,
      "milestone:profile-ready",
    ]);
    await mark(master.id, ["guides:off"], at(7));
    expect(await pendingMilestones(master, await guideState(master.id), { role: "EXECUTOR", profileReady: true })).toEqual([]);
  });

  it("покупатель не получает «Готово» мастера и наоборот", async () => {
    const f = await makeDeal();
    await mark(f.client.id, ["intro:CLIENT", "progress:profile-partial"], at(5));
    await mark(f.executor.id, ["intro:EXECUTOR"], at(5));
    await op(f.dealId, "HOLD", at(6));
    await op(f.dealId, "SPLIT_MASTER", at(7));
    await db.deal.update({ where: { id: f.dealId }, data: { acceptedAt: at(7) } });
    // Сделка принята — у покупателя только accepted (paid по принятой сделке не выдаётся, I3).
    expect(keys(await pendingMilestones(f.client, await guideState(f.client.id), { role: "CLIENT", profileReady: true }))).toEqual([
      `milestone:accepted:${f.dealId}`,
    ]);
    expect(keys(await pendingMilestones(f.executor, await guideState(f.executor.id), { role: "EXECUTOR" }))).toEqual([
      `milestone:first-payout:${f.dealId}`,
    ]);
  });
});
