import { describe, expect, it } from "vitest";
import { dealAt, dealOf, journalOf, makeDeal, makePhoto, PRICE, signAct, signContract } from "../../../test/factories/deal";
import { makeOperator } from "../../../test/factories";
import { computeDealMoney, computeSplit, moneyView } from "@/modules/payments";
import { db } from "@/platform/db";
import { getDealView, listDeals, openDispute, processDealMoney, resolveDispute, startWork, submitDisputePosition, submitReady } from "./index";

const money = computeDealMoney(PRICE);
const open = (user: Parameters<typeof openDispute>[0], dealId: string) => openDispute(user, { dealId, reason: "QUALITY", description: "Фасады не совпадают с договором" });
const sum = (journal: { type: string; amountTiyn: bigint; status: string }[], type: string) =>
  journal.filter((t) => t.type === type && t.status === "SUCCEEDED").reduce((a, t) => a + t.amountTiyn, 0n);

describe("открытие спора", () => {
  it("любая сторона с PAID_HOLD по READY: FREEZE суммы к выплате, блок денег жёлтый, уведомления", async () => {
    const f = await dealAt("IN_PROGRESS");
    const operator = await makeOperator();
    const { disputeId } = await openDispute(f.executor, { dealId: f.dealId, reason: "PAYMENT", description: "Покупатель не пускает на объект", photoIds: [await makePhoto(f.executor, "DISPUTE")] });
    expect(await db.dispute.findUniqueOrThrow({ where: { id: disputeId } })).toMatchObject({ status: "OPEN", openedInStatus: "IN_PROGRESS", openedById: f.executor.id });
    expect((await journalOf(f.dealId)).at(-1)).toMatchObject({ type: "FREEZE", status: "SUCCEEDED", amountTiyn: money.payoutTiyn, idempotencyKey: `freeze:${disputeId}` });
    expect(await moneyView(f.dealId)).toMatchObject({ kind: "frozen", amountTiyn: money.payoutTiyn });
    expect(await db.storedFile.count({ where: { disputeId } })).toBe(1);
    expect(await db.notification.count({ where: { userId: f.client.id, kind: "dispute.opened" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: operator.id, kind: "dispute.opened" } })).toBe(1);
    // Платная SMS — только второй стороне: оператор работает в панели.
    const smsTo = async (userId: string) => {
      const { id } = await db.notification.findFirstOrThrow({ where: { userId, kind: "dispute.opened" }, select: { id: true } });
      return db.job.count({ where: { kind: "notifications.sendSms", dedupeKey: `sms:${id}` } });
    };
    expect([await smsTo(f.client.id), await smsTo(operator.id)]).toEqual([1, 0]);
  });

  it("пока спор открыт — переходы запрещены; второй спор — CONFLICT (и параллельно)", async () => {
    const f = await dealAt("PAID_HOLD");
    const results = await Promise.allSettled([open(f.client, f.dealId), open(f.executor, f.dealId)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(open(f.client, f.dealId)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(startWork(f.executor, { dealId: f.dealId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.dispute.count({ where: { dealId: f.dealId } })).toBe(1);
  });

  it("до оплаты и после подписания акта — нельзя; оператор и чужой — нельзя", async () => {
    const f = await makeDeal();
    await signContract(f.dealId);
    await expect(open(f.client, f.dealId)).rejects.toMatchObject({ code: "CONFLICT" });
    const done = await dealAt("READY");
    await signAct(done.dealId);
    await expect(open(done.client, done.dealId)).rejects.toMatchObject({ code: "CONFLICT" });
    const ready = await dealAt("READY");
    await expect(open(await makeOperator(), ready.dealId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(open(f.client, ready.dealId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("акт подписал только покупатель — спор ещё можно открыть", async () => {
    const f = await dealAt("READY");
    const act = await db.document.findFirstOrThrow({ where: { dealId: f.dealId, kind: "ACCEPTANCE_ACT" } });
    const mine = { documentId: act.id, userId: f.client.id, party: "CLIENT" } as const;
    await db.handSignature.create({ data: { ...mine, typedName: "Покупатель", documentSha256: act.sha256 } });
    await db.signature.create({ data: { ...mine, method: "MOCK", signedSha256: act.sha256, signature: "подпись", certSubject: "Покупатель", certSerial: "1", verified: true } });
    expect(await getDealView(f.client, f.dealId)).toMatchObject({ next: { action: "waitMasterActSignature" }, can: { openDispute: true } });
    await open(f.client, f.dealId);
    expect(await db.dispute.count({ where: { dealId: f.dealId, status: "OPEN" } })).toBe(1);
  });

  it("позиции сторон — без контактов; после решения — нельзя", async () => {
    const f = await dealAt("READY");
    const { disputeId } = await open(f.client, f.dealId);
    await submitDisputePosition(f.client, { disputeId, position: "Звоните +7 701 123 45 67, всё покажу" });
    expect((await db.dispute.findUniqueOrThrow({ where: { id: disputeId } })).clientPosition).not.toContain("123 45 67");
    await resolveDispute(await makeOperator(), { disputeId, outcome: "CONTINUE", rationale: "Работа соответствует договору" });
    await expect(submitDisputePosition(f.executor, { disputeId, position: "Моя позиция по спору" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("фото к позиции и дополнению", () => {
  const POSITION = "Фасады соответствуют оферте, смотрите фото";
  const photosOf = (disputeId: string) => db.storedFile.findMany({ where: { disputeId }, orderBy: { sortOrder: "asc" }, select: { id: true, sortOrder: true } });
  const positionOf = async (disputeId: string) => (await db.dispute.findUniqueOrThrow({ where: { id: disputeId } })).executorPosition;

  it("вторая сторона прикладывает фото к позиции, открывшая — к дополнению: после уже приложенных, по порядку", async () => {
    const f = await dealAt("READY");
    const first = await makePhoto(f.client, "DISPUTE");
    const { disputeId } = await openDispute(f.client, { dealId: f.dealId, reason: "QUALITY", description: "Фасады не совпадают с офертой", photoIds: [first] });
    const [second, third, fourth] = [await makePhoto(f.executor, "DISPUTE"), await makePhoto(f.executor, "DISPUTE"), await makePhoto(f.client, "DISPUTE")];
    await submitDisputePosition(f.executor, { disputeId, position: POSITION, photoIds: [second, third] });
    await submitDisputePosition(f.client, { disputeId, position: "Добавляю фото при дневном свете", photoIds: [fourth] });
    expect(await photosOf(disputeId)).toEqual([first, second, third, fourth].map((id, sortOrder) => ({ id, sortOrder })));
  });

  it("чужое фото, фото не для спора и уже приложенное к другому спору — отказ целиком: ни фото, ни позиции", async () => {
    const f = await dealAt("READY");
    const { disputeId } = await open(f.client, f.dealId);
    const other = await dealAt("READY", { executor: f.executor });
    const taken = await makePhoto(f.executor, "DISPUTE");
    await openDispute(f.executor, { dealId: other.dealId, reason: "OTHER", description: "Покупатель не пускает на объект", photoIds: [taken] });
    const own = await makePhoto(f.executor, "DISPUTE");
    for (const bad of [await makePhoto(f.client, "DISPUTE"), await makePhoto(f.executor, "DELIVERY"), taken, "net-takogo"]) {
      await expect(submitDisputePosition(f.executor, { disputeId, position: POSITION, photoIds: [own, bad] })).rejects.toMatchObject({ code: "CONFLICT" });
    }
    expect(await photosOf(disputeId)).toEqual([]);
    expect(await positionOf(disputeId)).toBeNull();
  });

  it("фото, которое другая сторона уже приложила к этому спору, своим не станет — отказ", async () => {
    const f = await dealAt("READY");
    const theirs = await makePhoto(f.client, "DISPUTE");
    const { disputeId } = await openDispute(f.client, { dealId: f.dealId, reason: "QUALITY", description: "Фасады не совпадают с офертой", photoIds: [theirs] });
    await expect(submitDisputePosition(f.executor, { disputeId, position: POSITION, photoIds: [theirs] })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await db.storedFile.findUniqueOrThrow({ where: { id: theirs } })).uploadedById).toBe(f.client.id);
  });

  it("повтор и двойное нажатие: фото и запись в журнале — по одному, ошибки нет", async () => {
    const f = await dealAt("READY");
    const { disputeId } = await open(f.client, f.dealId);
    const photoIds = [await makePhoto(f.executor, "DISPUTE"), await makePhoto(f.executor, "DISPUTE")];
    const send = () => submitDisputePosition(f.executor, { disputeId, position: POSITION, photoIds });
    await Promise.all([send(), send()]);
    await send();
    expect((await photosOf(disputeId)).map((p) => p.id)).toEqual(photoIds);
    expect(await positionOf(disputeId)).toBe(POSITION);
    expect(await db.auditEvent.count({ where: { action: "dispute.position.submitted", scope: `deal:${f.dealId}` } })).toBe(1);
  });

  it("спор решён — фото не добавить; чужой человек и оператор — тоже", async () => {
    const f = await dealAt("READY");
    const { disputeId } = await open(f.client, f.dealId);
    const operator = await makeOperator();
    const stranger = await dealAt("PAID_HOLD");
    const send = async (user: typeof f.client) => submitDisputePosition(user, { disputeId, position: POSITION, photoIds: [await makePhoto(user, "DISPUTE")] });
    await expect(send(stranger.executor)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(send(operator)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await resolveDispute(operator, { disputeId, outcome: "CONTINUE", rationale: "Претензия не подтвердилась" });
    await expect(send(f.executor)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await photosOf(disputeId)).toEqual([]);
  });
});

describe("список сделок: открытый спор (hasOpenDispute)", () => {
  it("то же правило, что на экране сделки: спор OPEN — true; до спора и после решения — false; у обеих сторон", async () => {
    const f = await dealAt("IN_PROGRESS");
    const item = async (user: typeof f.client) => (await listDeals(user)).find((d) => d.id === f.dealId);
    expect((await item(f.client))?.hasOpenDispute).toBe(false);
    const { disputeId } = await open(f.client, f.dealId);
    expect((await item(f.client))?.hasOpenDispute).toBe(true);
    expect((await item(f.executor))?.hasOpenDispute).toBe(true);
    await resolveDispute(await makeOperator(), { disputeId, outcome: "CONTINUE", rationale: "Претензия не подтвердилась" });
    expect((await item(f.client))?.hasOpenDispute).toBe(false);
  });

  it("needsPosition: позиции ждут от второй стороны, пока её нет; открывшего спор и оператора не просят", async () => {
    const f = await dealAt("IN_PROGRESS");
    const operator = await makeOperator();
    const waits = async (user: typeof f.client, dealId = f.dealId) => (await listDeals(user)).find((d) => d.id === dealId)?.needsPosition;
    expect(await waits(f.executor)).toBe(false);
    const { disputeId } = await open(f.client, f.dealId);
    expect([await waits(f.client), await waits(f.executor), await waits(operator)]).toEqual([false, true, false]);
    await submitDisputePosition(f.executor, { disputeId, position: "Фасады те, что в договоре" });
    expect(await waits(f.executor)).toBe(false);

    // Решённый спор позиции не ждёт, даже если вторая сторона её так и не дала.
    const g = await dealAt("READY");
    const other = await open(g.executor, g.dealId);
    expect(await waits(g.client, g.dealId)).toBe(true);
    await resolveDispute(operator, { disputeId: other.disputeId, outcome: "CONTINUE", rationale: "Претензия не подтвердилась" });
    expect(await waits(g.client, g.dealId)).toBe(false);
  });

  it("экран сделки: кто открыл спор — по сделке, а не по роли смотрящего", async () => {
    for (const who of ["client", "executor"] as const) {
      const f = await dealAt("IN_PROGRESS");
      await open(f[who], f.dealId);
      const party = who === "client" ? "CLIENT" : "EXECUTOR";
      for (const viewer of [f.client, f.executor]) expect((await getDealView(viewer, f.dealId)).dispute).toMatchObject({ openedBy: party });
    }
  });
});

describe.each(["PAID_HOLD", "READY"] as const)("решение спора на %s (ADR-009 раздел 3)", (step) => {
  it("CONTINUE: UNFREEZE, статус прежний, сделка идёт дальше", async () => {
    const f = await dealAt(step);
    const { disputeId } = await open(f.client, f.dealId);
    await resolveDispute(await makeOperator(), { disputeId, outcome: "CONTINUE", rationale: "Претензия не подтвердилась" });
    expect(await dealOf(f.dealId)).toMatchObject({ status: step });
    expect((await journalOf(f.dealId)).map((t) => t.type)).toEqual(["HOLD", "FREEZE", "UNFREEZE"]);
    expect(await moneyView(f.dealId)).toMatchObject({ kind: "protected" });
    if (step === "PAID_HOLD") await startWork(f.executor, { dealId: f.dealId });
    else await signAct(f.dealId);
    expect((await dealOf(f.dealId)).status).not.toBe(step);
  });

  it("FULL_REFUND: возврат всего оплаченного (и защиты), REFUNDED, доход платформы 0", async () => {
    const f = await dealAt(step);
    const { disputeId } = await open(f.executor, f.dealId);
    await resolveDispute(await makeOperator(), { disputeId, outcome: "FULL_REFUND", rationale: "Работы не выполнены" });
    expect(await dealOf(f.dealId)).toMatchObject({ status: "REFUNDED" });
    const journal = await journalOf(f.dealId);
    expect(journal.map((t) => t.type)).toEqual(["HOLD", "FREEZE", "UNFREEZE", "REFUND"]);
    expect(sum(journal, "REFUND")).toBe(money.buyerTotalTiyn);
    expect(sum(journal, "SPLIT_PLATFORM")).toBe(0n);
    expect(await moneyView(f.dealId)).toMatchObject({ kind: "refunded", bankBalanceTiyn: 0n });
  });

  it("PARTIAL_SPLIT: мастеру ⌊Y×0,94⌋, платформе Y − выплата, остаток — покупателю; журнал сходится до тиына", async () => {
    const f = await dealAt(step);
    const { disputeId } = await open(f.client, f.dealId);
    const share = 33_333_33n;
    await resolveDispute(await makeOperator(), { disputeId, outcome: "PARTIAL_SPLIT", masterShareTiyn: share.toString(), rationale: "Сделана треть работ" });
    expect(await dealOf(f.dealId)).toMatchObject({ status: "SPLIT_PAYOUT" });
    const split = computeSplit(PRICE, share);
    const journal = await journalOf(f.dealId);
    expect(sum(journal, "SPLIT_MASTER")).toBe(split.masterTiyn);
    expect(sum(journal, "SPLIT_PLATFORM")).toBe(split.platformTiyn);
    expect(sum(journal, "REFUND")).toBe(split.refundTiyn);
    expect(sum(journal, "HOLD")).toBe(sum(journal, "SPLIT_MASTER") + sum(journal, "SPLIT_PLATFORM") + sum(journal, "REFUND"));
    expect(await moneyView(f.dealId)).toMatchObject({ kind: "completed", paidToMasterTiyn: split.masterTiyn, refundedTiyn: split.refundTiyn, protectionTiyn: computeDealMoney(share).protectionTiyn, bankBalanceTiyn: 0n });
    // Раздел по спору — не завершённый заказ: грейд не растёт.
    expect(await db.grade.findUnique({ where: { executorId: f.executor.executor.id } })).toBeNull();
  });
});

describe("решение спора — проверки", () => {
  it("доля мастера: обязательна только для PARTIAL_SPLIT, 0 < Y ≤ X; не оператор — FORBIDDEN; двойное решение — CONFLICT", async () => {
    const f = await dealAt("IN_PROGRESS");
    const { disputeId } = await open(f.client, f.dealId);
    const operator = await makeOperator();
    const rationale = "Обоснование решения оператора";
    await expect(resolveDispute(operator, { disputeId, outcome: "PARTIAL_SPLIT", rationale })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(resolveDispute(operator, { disputeId, outcome: "CONTINUE", masterShareTiyn: 1n, rationale })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(resolveDispute(operator, { disputeId, outcome: "PARTIAL_SPLIT", masterShareTiyn: 0n, rationale })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(resolveDispute(operator, { disputeId, outcome: "PARTIAL_SPLIT", masterShareTiyn: PRICE + 1n, rationale })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(resolveDispute(f.client, { disputeId, outcome: "CONTINUE", rationale })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const results = await Promise.allSettled([
      resolveDispute(operator, { disputeId, outcome: "FULL_REFUND", rationale }),
      resolveDispute(operator, { disputeId, outcome: "FULL_REFUND", rationale }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.moneyTransaction.count({ where: { dealId: f.dealId, type: "REFUND" } })).toBe(1);
  });

  it("повторное решение с разделом (параллельно и позже): операции журнала — по одной, суммы те же", async () => {
    const f = await dealAt("READY", { priceTiyn: 250_000_000n });
    const { disputeId } = await open(f.client, f.dealId);
    const operator = await makeOperator();
    const split = () => resolveDispute(operator, { disputeId, outcome: "PARTIAL_SPLIT", masterShareTiyn: 100_000_000n, rationale: "Сделана часть работ" });
    const results = await Promise.allSettled([split(), split()]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });
    await expect(split()).rejects.toMatchObject({ code: "CONFLICT" });
    await processDealMoney(f.dealId);
    const paidOut = (await journalOf(f.dealId)).filter((t) => ["RELEASE", "SPLIT_MASTER", "SPLIT_PLATFORM", "REFUND"].includes(t.type));
    expect(paidOut.map((t) => t.type).sort()).toEqual(["REFUND", "RELEASE", "SPLIT_MASTER", "SPLIT_PLATFORM"]);
    expect([sum(paidOut, "SPLIT_MASTER"), sum(paidOut, "SPLIT_PLATFORM"), sum(paidOut, "REFUND")]).toEqual([94_000_000n, 6_000_000n, 150_000_000n]);
    expect(await dealOf(f.dealId)).toMatchObject({ status: "SPLIT_PAYOUT" });
    expect(await moneyView(f.dealId)).toMatchObject({ bankBalanceTiyn: 0n });
  });

  it("Y = X — вся цена мастеру: возврата нет, доход платформы как при обычной выплате", async () => {
    const f = await dealAt("IN_PROGRESS");
    const { disputeId } = await open(f.client, f.dealId);
    await resolveDispute(await makeOperator(), { disputeId, outcome: "PARTIAL_SPLIT", masterShareTiyn: PRICE, rationale: "Работа выполнена полностью" });
    const journal = await journalOf(f.dealId);
    expect(journal.some((t) => t.type === "REFUND")).toBe(false);
    expect(sum(journal, "SPLIT_PLATFORM")).toBe(money.platformIncomeTiyn);
  });

  it("после CONTINUE на IN_PROGRESS мастер сдаёт работу", async () => {
    const f = await dealAt("IN_PROGRESS");
    const { disputeId } = await open(f.client, f.dealId);
    await resolveDispute(await makeOperator(), { disputeId, outcome: "CONTINUE", rationale: "Продолжить работу по договору" });
    await submitReady(f.executor, { dealId: f.dealId, photoIds: [await makePhoto(f.executor)] });
    expect(await dealOf(f.dealId)).toMatchObject({ status: "READY" });
  });
});
