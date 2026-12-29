import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import type { DealStatus } from "@/generated/prisma/enums";
import type { DealView, NextAction } from "@/modules/deal-core";
import type { MoneyBlock } from "@/modules/payments";
import {
  dealChip,
  dealMoneyLine,
  dealStepsView,
  masterConsentMissing,
  payWaitsMaster,
  paymentWait,
  progressCaption,
  quietChip,
  resolvedOutcome,
  stoppedLabel,
  type DealChip,
  type DealMoneyLine,
} from "./deal-summary";

const s = ru.app.buyer.home.deal;
const st = ru.app.deal.status;
const steps = ru.app.deal.steps;

describe("dealStepsView: полный ход сделки", () => {
  it.each([
    ["CREATED", false, ["current", "todo", "todo", "todo", "todo", "todo"]],
    ["CREATED", true, ["done", "current", "todo", "todo", "todo", "todo"]],
    ["PAID_HOLD", true, ["done", "done", "current", "todo", "todo", "todo"]],
    ["IN_PROGRESS", true, ["done", "done", "current", "todo", "todo", "todo"]],
    ["READY", true, ["done", "done", "done", "done", "current", "todo"]],
    ["ACCEPTED", true, ["done", "done", "done", "done", "done", "current"]],
    ["SPLIT_PAYOUT", true, ["done", "done", "done", "done", "done", "done"]],
  ] as const)("%s, оферта заключена: %s", (status, signed, states) => {
    const view = dealStepsView({ status, signed, hasOpenDispute: false }, null, "CLIENT");
    expect(view.kind === "steps" ? view.items.map((i) => i.state) : null).toEqual(states);
  });

  it("подписи шкалы — те же, что в строке «Шаг N из 6»: первый — «Подпись оферты», второй — «Оплата», последний — «Оплата мастеру»", () => {
    const view = dealStepsView({ status: "PAID_HOLD", signed: true, hasOpenDispute: false }, null, "CLIENT");
    expect(view.kind === "steps" ? view.items.map((i) => i.label) : null).toEqual([...steps]);
    expect(steps.slice(0, 2)).toEqual(["Подпись оферты", "Оплата"]);
    expect(steps.at(-1)).toBe("Оплата мастеру");
    expect(view.kind === "steps" ? view.caption : null).toBe("Шаг 3 из 6: Изготовление");
    expect(steps.join(" ")).not.toMatch(/выплат/i);
  });

  it("спор, отмена, возврат — строка вместо шкалы; возврат — «Сделка закрыта» (о деньгах говорят плашка и блок денег)", () => {
    expect(dealStepsView({ status: "READY", signed: true, hasOpenDispute: true }, null, "CLIENT")).toEqual({ kind: "stopped", label: s.stopped.dispute });
    expect(dealStepsView({ status: "CANCELLED", signed: true, hasOpenDispute: false }, null, "CLIENT")).toEqual({ kind: "stopped", label: s.stopped.cancelled });
    expect(dealStepsView({ status: "REFUNDED", signed: true, hasOpenDispute: false }, null, "CLIENT")).toEqual({ kind: "stopped", label: "Сделка закрыта" });
  });

  it("спор решён разделом или возвратом — шкала остановлена; «продолжить» — обычная шкала", () => {
    expect(dealStepsView({ status: "SPLIT_PAYOUT", signed: true, hasOpenDispute: false }, "PARTIAL_SPLIT", "CLIENT")).toEqual({ kind: "stopped", label: ru.app.deal.card.steps.disputeSplit });
    expect(dealStepsView({ status: "SPLIT_PAYOUT", signed: true, hasOpenDispute: false }, "FULL_PAYOUT", "CLIENT")).toEqual({ kind: "stopped", label: "Спор решён — оплата мастеру" });
    expect(dealStepsView({ status: "READY", signed: true, hasOpenDispute: false }, "FULL_REFUND", "CLIENT")).toEqual({ kind: "stopped", label: ru.app.deal.card.steps.disputeRefund });
    expect(dealStepsView({ status: "REFUNDED", signed: true, hasOpenDispute: false }, "FULL_REFUND", "CLIENT")).toEqual({ kind: "stopped", label: s.stopped.refunded });
    expect(dealStepsView({ status: "IN_PROGRESS", signed: true, hasOpenDispute: false }, "CONTINUE", "CLIENT").kind).toBe("steps");
  });
});

describe("resolvedOutcome: исход спора словами экрана", () => {
  const deal = (dispute: Partial<NonNullable<DealView["dispute"]>> | null) => ({ money: { priceTiyn: 100n }, dispute: dispute as DealView["dispute"] });
  it("вся цена мастеру — отдельный исход; часть, возврат, «продолжить» — как решил оператор; спор открыт или не было — null", () => {
    expect(resolvedOutcome(deal({ status: "RESOLVED", outcome: "PARTIAL_SPLIT", masterShareTiyn: 100n }))).toBe("FULL_PAYOUT");
    expect(resolvedOutcome(deal({ status: "RESOLVED", outcome: "PARTIAL_SPLIT", masterShareTiyn: 99n }))).toBe("PARTIAL_SPLIT");
    expect(resolvedOutcome(deal({ status: "RESOLVED", outcome: "FULL_REFUND", masterShareTiyn: null }))).toBe("FULL_REFUND");
    expect(resolvedOutcome(deal({ status: "RESOLVED", outcome: "CONTINUE", masterShareTiyn: null }))).toBe("CONTINUE");
    expect(resolvedOutcome(deal({ status: "OPEN", outcome: null }))).toBeNull();
    expect(resolvedOutcome(deal(null))).toBeNull();
  });
});

describe("progressCaption", () => {
  it("«Шаг N из 6: …» с подписями шкалы, «Все шаги пройдены», остановленный — без строки", () => {
    expect(progressCaption({ kind: "steps", done: 1, total: 6 }, "CLIENT")).toBe("Шаг 2 из 6: Оплата");
    expect(progressCaption({ kind: "steps", done: 0, total: 6 }, "CLIENT")).toBe("Шаг 1 из 6: Подпись оферты");
    expect(progressCaption({ kind: "steps", done: 6, total: 6 }, "CLIENT")).toBe(ru.app.deal.allStepsDone);
    expect(progressCaption({ kind: "stopped", reason: "dispute" }, "CLIENT")).toBeNull();
  });
});

describe("dealChip: плашка называет текущий шаг — одна функция для главной, списка и карточки", () => {
  const awaiting = (payment: "none" | "PENDING" | "FAILED"): MoneyBlock => ({ kind: "awaiting", payment, bankBalanceTiyn: 0n, isTest: false });
  const protectedBlock: MoneyBlock = { kind: "protected", amountTiyn: 1n, reservedAt: new Date(), operationRef: null, bankBalanceTiyn: 1n, isTest: false };
  const completed = (refundedTiyn: bigint): MoneyBlock => ({
    kind: "completed",
    paidToMasterTiyn: 1n,
    protectionTiyn: 1n,
    refundedTiyn,
    settled: false,
    completedAt: null,
    bankBalanceTiyn: 1n,
    isTest: false,
  });
  const refundedBlock: MoneyBlock = { kind: "refunded", amountTiyn: 1n, settled: true, refundedAt: new Date(), bankBalanceTiyn: 0n, isTest: false };

  type Row = [string, DealStatus, NextAction | null, boolean, MoneyBlock, { dispute?: boolean; needsPosition?: boolean; waitsMaster?: boolean; provider?: string }, string, DealChip["tone"]];
  const ROWS: Row[] = [
    ["оферта ждёт моей подписи", "CREATED", "signContract", true, awaiting("none"), {}, st.signOffer, "warn"],
    ["ждём подпись мастера", "CREATED", "waitContractSignature", false, awaiting("none"), {}, st.waitOffer, "neutral"],
    ["оферта заключена, ждём согласие мастера банку", "CREATED", "pay", true, awaiting("none"), { waitsMaster: true }, st.waitMasterBank, "neutral"],
    ["можно платить", "CREATED", "pay", true, awaiting("none"), {}, st.pay, "warn"],
    ["прошлая оплата не прошла — снова «Оплатите заказ»", "CREATED", "pay", true, awaiting("FAILED"), {}, st.pay, "warn"],
    ["ждём перевод (ручной провайдер)", "CREATED", "waitPaymentConfirmation", false, awaiting("PENDING"), { provider: "MANUAL" }, st.transfer, "neutral"],
    ["онлайн-оплата у банка", "CREATED", "waitPaymentConfirmation", false, awaiting("PENDING"), { provider: "FREEDOMPAY" }, st.processing, "neutral"],
    ["оплачено, ждём начала", "PAID_HOLD", "waitStart", false, protectedBlock, {}, st.protected, "accent"],
    ["мастер делает мебель", "IN_PROGRESS", "waitReady", false, protectedBlock, {}, st.inWork, "neutral"],
    ["готово, нужна моя приёмка", "READY", "signAct", true, protectedBlock, {}, st.accept, "warn"],
    ["я принял(а), ждём подпись мастера на акте", "READY", "waitMasterActSignature", false, protectedBlock, {}, st.waitAct, "neutral"],
    ["ждём выплату", "ACCEPTED", "waitPayout", false, completed(0n), {}, st.finishing, "neutral"],
    ["завершена", "SPLIT_PAYOUT", "done", false, completed(0n), {}, st.done, "accent"],
    ["завершена, ждёт отзыва — всё равно «Завершена»", "SPLIT_PAYOUT", "leaveReview", true, completed(0n), {}, st.done, "accent"],
    ["отмена после оплаты, деньги возвращаются", "PAID_HOLD", "waitRefund", false, protectedBlock, {}, st.refunding, "neutral"],
    ["спор открыт", "IN_PROGRESS", "waitDispute", false, protectedBlock, { dispute: true }, st.dispute, "warn"],
    ["спор открыл мастер, моей позиции нет", "IN_PROGRESS", "waitDispute", false, protectedBlock, { dispute: true, needsPosition: true }, st.disputeMine, "warn"],
    ["спор открыт важнее ожидания оплаты", "CREATED", "waitPaymentConfirmation", false, awaiting("PENDING"), { dispute: true, provider: "MANUAL" }, st.dispute, "warn"],
    ["спор решён разделом, выплата идёт", "ACCEPTED", "waitPayout", false, completed(5n), {}, st.disputeResolved, "neutral"],
    ["спор решён разделом, сделка закрыта", "SPLIT_PAYOUT", "done", false, completed(5n), {}, st.disputeResolved, "neutral"],
    ["спор решён: вся цена мастеру, банк переводит — не «возвращаются»", "READY", "waitRefund", false, completed(0n), {}, st.disputeResolved, "neutral"],
    ["отменена", "CANCELLED", "cancelled", false, awaiting("none"), {}, st.cancelled, "neutral"],
    ["деньги возвращены", "REFUNDED", "refunded", false, refundedBlock, {}, st.refunded, "neutral"],
    ["«что дальше» неизвестно: создана", "CREATED", null, false, awaiting("none"), {}, st.offer, "neutral"],
    ["«что дальше» неизвестно: оплачено", "PAID_HOLD", null, false, protectedBlock, {}, st.protected, "accent"],
    ["«что дальше» неизвестно: работа идёт", "IN_PROGRESS", null, false, protectedBlock, {}, st.inWork, "neutral"],
    ["«что дальше» неизвестно: сдана", "READY", null, false, protectedBlock, {}, st.handedOver, "neutral"],
    ["«что дальше» неизвестно: принята", "ACCEPTED", null, false, completed(0n), {}, st.finishing, "neutral"],
    ["«что дальше» неизвестно, но оплата у банка — по журналу", "CREATED", null, false, awaiting("PENDING"), { provider: "MANUAL" }, st.transfer, "neutral"],
    ["шаг мастера (не покупателя) — по статусу", "IN_PROGRESS", "submitReady", true, protectedBlock, {}, st.inWork, "neutral"],
  ];

  it.each(ROWS)("%s", (_name, status, action, mine, money, o, text, tone) => {
    const chip = dealChip({
      side: "CLIENT",
      status,
      hasOpenDispute: o.dispute ?? false,
      next: action ? { action, mine } : null,
      needsPosition: o.needsPosition ?? false,
      payWaitsMaster: o.waitsMaster ?? false,
      money,
      paymentProvider: o.provider ?? "MOCK",
    });
    expect(chip).toEqual({ text, tone });
  });

  it("один текст — один тон; у каждого текста словаря есть строка таблицы", () => {
    const tones = new Map<string, string>();
    for (const [, , , , , , text, tone] of ROWS) {
      expect(tones.get(text) ?? tone).toBe(tone);
      tones.set(text, tone);
    }
    expect([...tones.keys()].sort()).toEqual(Object.values(st).sort());
  });

  it("paymentWait: ожидание оплаты по журналу — только у CREATED с оплатой в обработке", () => {
    expect(paymentWait({ status: "CREATED", money: awaiting("PENDING"), paymentProvider: "MANUAL" })).toBe("transfer");
    expect(paymentWait({ status: "CREATED", money: awaiting("PENDING"), paymentProvider: "MOCK" })).toBe("online");
    expect(paymentWait({ status: "CREATED", money: awaiting("none"), paymentProvider: "MANUAL" })).toBeNull();
    expect(paymentWait({ status: "PAID_HOLD", money: protectedBlock, paymentProvider: "MANUAL" })).toBeNull();
  });

  it("payWaitsMaster: только оплата покупателя и только без отметки мастера", () => {
    expect(payWaitsMaster({ action: "pay", mine: true }, { other: false })).toBe(true);
    expect(payWaitsMaster({ action: "pay", mine: true }, { other: true })).toBe(false);
    expect(payWaitsMaster({ action: "pay", mine: true }, null)).toBe(false);
    expect(payWaitsMaster({ action: "signContract", mine: true }, { other: false })).toBe(false);
  });
});

describe("сторона мастера: плашка, ход, строка денег", () => {
  const ms = ru.app.master.deal.status;
  const awaiting = (payment: "none" | "PENDING" | "FAILED"): MoneyBlock => ({ kind: "awaiting", payment, bankBalanceTiyn: 0n, isTest: false });
  const protectedBlock: MoneyBlock = { kind: "protected", amountTiyn: 102_000_00n, reservedAt: new Date(), operationRef: null, bankBalanceTiyn: 102_000_00n, isTest: false };
  const frozen: MoneyBlock = { kind: "frozen", amountTiyn: 102_000_00n, frozenAt: new Date(), bankBalanceTiyn: 102_000_00n, isTest: false };
  const completed = (refundedTiyn: bigint, settled = false): MoneyBlock => ({
    kind: "completed",
    paidToMasterTiyn: 96_000_00n,
    protectionTiyn: 2_000_00n,
    refundedTiyn,
    settled,
    completedAt: null,
    paidTiyn: 102_000_00n,
    bankBalanceTiyn: 0n,
    isTest: false,
  });
  const paidToMaster = { ...completed(0n), masterPaid: true } as MoneyBlock;
  const refundedBlock = (settled: boolean): MoneyBlock => ({ kind: "refunded", amountTiyn: 102_000_00n, settled, refundedAt: null, bankBalanceTiyn: 0n, isTest: false });

  type Row = [string, DealStatus, NextAction | null, boolean, MoneyBlock, { dispute?: boolean; needsPosition?: boolean; consentMissing?: boolean; provider?: string }, string, DealChip["tone"]];
  /** По строке на каждое действие, которое модуль отдаёт мастеру, и на каждое состояние журнала, меняющее плашку. */
  const ROWS: Row[] = [
    ["оферта ждёт моей подписи", "CREATED", "signContract", true, awaiting("none"), {}, ms.signOffer, "warn"],
    ["я подписал, ждём покупателя", "CREATED", "waitContractSignature", false, awaiting("none"), {}, ms.waitOffer, "neutral"],
    ["оферта заключена, ждём оплату", "CREATED", "waitPayment", false, awaiting("none"), {}, ms.waitPay, "neutral"],
    ["прошлая оплата не прошла — всё равно ждём оплату", "CREATED", "waitPayment", false, awaiting("FAILED"), {}, ms.waitPay, "neutral"],
    ["оферта заключена, моего согласия для банка нет — мой шаг", "CREATED", "waitPayment", false, awaiting("none"), { consentMissing: true }, ms.bankConsent, "warn"],
    ["онлайн-оплата у банка", "CREATED", "waitPaymentConfirmation", false, awaiting("PENDING"), { provider: "FREEDOMPAY" }, ms.processing, "neutral"],
    ["перевод по реквизитам — ждём оплату покупателя (не «ваш перевод»)", "CREATED", "waitPaymentConfirmation", false, awaiting("PENDING"), { provider: "MANUAL" }, ms.waitPay, "neutral"],
    ["оплачено — начните работу", "PAID_HOLD", "startWork", true, protectedBlock, {}, ms.start, "warn"],
    ["работа идёт — сдать, когда готово", "IN_PROGRESS", "submitReady", true, protectedBlock, {}, ms.inWork, "neutral"],
    ["работа сдана, подпишите акт", "READY", "signActEcp", true, protectedBlock, {}, ms.signAct, "warn"],
    ["акт подписан мной, ждём приёмку", "READY", "waitAct", false, protectedBlock, {}, ms.waitAct, "neutral"],
    ["банк переводит оплату", "ACCEPTED", "waitPayout", false, completed(0n), {}, ms.finishing, "neutral"],
    ["оплата у мастера, банк заканчивает остальное", "ACCEPTED", "waitPayout", false, paidToMaster, {}, ms.paid, "neutral"],
    ["завершена", "SPLIT_PAYOUT", "done", false, completed(0n, true), {}, ms.done, "accent"],
    ["отмена после оплаты, деньги возвращаются покупателю", "PAID_HOLD", "waitRefund", false, protectedBlock, {}, ms.refunding, "neutral"],
    ["спор открыт", "IN_PROGRESS", "waitDispute", false, frozen, { dispute: true }, ms.dispute, "warn"],
    ["спор открыл покупатель, моей позиции нет", "IN_PROGRESS", "waitDispute", false, frozen, { dispute: true, needsPosition: true }, ms.disputeMine, "warn"],
    ["спор решён разделом", "SPLIT_PAYOUT", "done", false, completed(5n, true), {}, ms.disputeResolved, "neutral"],
    ["отменена", "CANCELLED", "cancelled", false, awaiting("none"), {}, ms.cancelled, "neutral"],
    ["деньги возвращены покупателю", "REFUNDED", "refunded", false, refundedBlock(true), {}, ms.refunded, "neutral"],
    ["«что дальше» неизвестно: создана", "CREATED", null, false, awaiting("none"), {}, ms.offer, "neutral"],
    ["«что дальше» неизвестно: оплачено", "PAID_HOLD", null, false, protectedBlock, {}, ms.protected, "accent"],
    ["«что дальше» неизвестно: в работе", "IN_PROGRESS", null, false, protectedBlock, {}, ms.inWork, "neutral"],
    ["«что дальше» неизвестно: сдана", "READY", null, false, protectedBlock, {}, ms.handedOver, "neutral"],
    ["«что дальше» неизвестно: принята", "ACCEPTED", null, false, completed(0n), {}, ms.finishing, "neutral"],
    ["шаг покупателя (не мастера) — по статусу", "CREATED", "pay", true, awaiting("none"), {}, ms.offer, "neutral"],
  ];

  it.each(ROWS)("%s", (_name, status, action, mine, money, o, text, tone) => {
    const chip = dealChip({
      side: "EXECUTOR",
      status,
      hasOpenDispute: o.dispute ?? false,
      next: action ? { action, mine } : null,
      needsPosition: o.needsPosition ?? false,
      consentMissing: o.consentMissing ?? false,
      money,
      paymentProvider: o.provider ?? "MOCK",
    });
    expect(chip).toEqual({ text, tone });
  });

  it("один текст — один тон; у каждого текста словаря мастера есть строка таблицы", () => {
    const tones = new Map<string, string>();
    for (const [, , , , , , text, tone] of ROWS) {
      expect(tones.get(text) ?? tone).toBe(tone);
      tones.set(text, tone);
    }
    expect([...tones.keys()].sort()).toEqual(Object.values(ms).sort());
  });

  it("шаги покупателя и оператора мастеру не дают «вашего шага»: плашка по статусу", () => {
    for (const action of ["pay", "waitStart", "waitReady", "signAct", "waitMasterActSignature", "leaveReview", "resolveDispute", "none"] as const) {
      const chip = dealChip({ side: "EXECUTOR", status: "IN_PROGRESS", hasOpenDispute: false, next: { action, mine: true }, money: protectedBlock, paymentProvider: "MOCK" });
      expect(chip).toEqual({ text: ms.inWork, tone: "neutral" });
    }
  });

  it("признак покупателя «ждём согласие мастера» мастеру ничего не меняет, а согласие мастера — покупателю", () => {
    const base = { status: "CREATED" as const, hasOpenDispute: false, money: awaiting("none"), paymentProvider: "MOCK" };
    expect(dealChip({ ...base, side: "EXECUTOR", next: { action: "waitPayment", mine: false }, payWaitsMaster: true }).text).toBe(ms.waitPay);
    expect(dealChip({ ...base, side: "CLIENT", next: { action: "pay", mine: true }, consentMissing: true }).text).toBe(st.pay);
  });

  it("masterConsentMissing: только ожидание оплаты и только без своей отметки", () => {
    expect(masterConsentMissing({ action: "waitPayment" }, { mine: false })).toBe(true);
    expect(masterConsentMissing({ action: "waitPayment" }, { mine: true })).toBe(false);
    expect(masterConsentMissing({ action: "waitPayment" }, null)).toBe(false);
    expect(masterConsentMissing({ action: "signContract" }, { mine: false })).toBe(false);
    expect(masterConsentMissing(null, { mine: false })).toBe(false);
  });

  it("ход: те же шесть этапов, последний — «Оплата вам»; спор — «оплата вам приостановлена»", () => {
    const view = dealStepsView({ status: "PAID_HOLD", signed: true, hasOpenDispute: false }, null, "EXECUTOR");
    expect(view.kind === "steps" ? view.items.map((i) => i.label) : null).toEqual([...ru.app.master.deal.steps]);
    expect(ru.app.master.deal.steps.at(-1)).toBe("Оплата вам");
    expect(view.kind === "steps" ? view.caption : null).toBe("Шаг 3 из 6: Изготовление");
    expect(progressCaption({ kind: "steps", done: 5, total: 6 }, "EXECUTOR")).toBe("Шаг 6 из 6: Оплата вам");
    expect(dealStepsView({ status: "READY", signed: true, hasOpenDispute: true }, null, "EXECUTOR")).toEqual({ kind: "stopped", label: ru.app.master.deal.stopped.dispute });
    expect(stoppedLabel("dispute", "EXECUTOR")).toBe("Открыт спор — оплата вам приостановлена");
    expect(stoppedLabel("cancelled", "EXECUTOR")).toBe(ru.app.master.deal.stopped.cancelled);
    expect(dealStepsView({ status: "READY", signed: true, hasOpenDispute: false }, "FULL_REFUND", "EXECUTOR")).toEqual({ kind: "stopped", label: ru.app.master.deal.stepsStopped.disputeRefund });
    expect(dealStepsView({ status: "SPLIT_PAYOUT", signed: true, hasOpenDispute: false }, "PARTIAL_SPLIT", "EXECUTOR")).toEqual({ kind: "stopped", label: ru.app.master.deal.stepsStopped.disputeSplit });
    expect(dealStepsView({ status: "SPLIT_PAYOUT", signed: true, hasOpenDispute: false }, "FULL_PAYOUT", "EXECUTOR")).toEqual({ kind: "stopped", label: "Спор решён — оплата вам" });
  });

  describe("строка денег мастера: без сумм покупателя", () => {
    const l = ru.app.master.deal.line;
    /** Смета мастера из модуля (`partyEstimate("EXECUTOR")`): 100 000 ₸ − гарантия 4% = 96 000 ₸. */
    const estimate = { totalTiyn: 96_000_00n };
    it.each<[string, MoneyBlock, DealMoneyLine]>([
      ["до оплаты — вы получите (смета мастера)", awaiting("none"), { amountTiyn: 96_000_00n, label: l.awaiting }],
      ["деньги в банке — вы получите, а не сумма покупателя в банке", protectedBlock, { amountTiyn: 96_000_00n, label: l.protected }],
      ["спор — без суммы", frozen, { amountTiyn: null, label: l.frozen }],
      ["банк переводит — его часть из журнала", completed(0n), { amountTiyn: 96_000_00n, label: l.payoutPending }],
      ["получено, а банк ещё проводит остальное", paidToMaster, { amountTiyn: 96_000_00n, label: l.payoutDone }],
      ["получено", completed(0n, true), { amountTiyn: 96_000_00n, label: l.payoutDone }],
      ["возврат покупателю — без суммы", refundedBlock(false), { amountTiyn: null, label: l.refundPending }],
      ["возвращено покупателю — без суммы", refundedBlock(true), { amountTiyn: null, label: l.refundDone }],
    ])("%s", (_name, money, line) => {
      expect(dealMoneyLine(money, estimate, "EXECUTOR", "IN_PROGRESS")).toEqual(line);
      // Сумма покупателя (цена с защитой 2%) мастеру не показывается ни в одном состоянии.
      expect(dealMoneyLine(money, estimate, "EXECUTOR", "IN_PROGRESS").amountTiyn).not.toBe(102_000_00n);
    });

    it("покупателю строка прежняя: к оплате и в банке — его суммы", () => {
      expect(dealMoneyLine(awaiting("none"), { totalTiyn: 102_000_00n }, "CLIENT", "CREATED")).toEqual({ amountTiyn: 102_000_00n, label: ru.app.deal.line.toPay });
      expect(dealMoneyLine(protectedBlock, { totalTiyn: 102_000_00n }, "CLIENT", "PAID_HOLD")).toEqual({ amountTiyn: 102_000_00n, label: ru.app.deal.line.inBank });
      expect(dealMoneyLine(completed(0n), { totalTiyn: 102_000_00n }, "CLIENT", "ACCEPTED")).toEqual({ amountTiyn: null, label: ru.app.deal.line.payoutPending });
    });

    it.each(["none", "FAILED"] as const)("отменена без оплаты (%s — в том числе после снятого запроса) — обеим «Оплаты не было», без суммы", (payment) => {
      for (const side of ["CLIENT", "EXECUTOR"] as const) {
        expect(dealMoneyLine(awaiting(payment), estimate, side, "CANCELLED")).toEqual({ amountTiyn: null, label: "Оплаты не было" });
        // Идёт — прежняя строка: сумму ещё платить.
        expect(dealMoneyLine(awaiting(payment), estimate, side, "CREATED").amountTiyn).toBe(96_000_00n);
      }
    });
  });
});

describe("quietChip: плашки обычного хода в списке и на главной не показываются", () => {
  it("обычный ход — без плашки; оплата в обработке, перевод и ожидание другой стороны — остаются", () => {
    expect(quietChip({ text: st.inWork, tone: "neutral" })).toBeNull();
    expect(quietChip({ text: st.protected, tone: "accent" })).toBeNull();
    expect(quietChip({ text: ru.app.master.deal.status.inWork, tone: "neutral" })).toBeNull();
    expect(quietChip({ text: ru.app.master.deal.status.paid, tone: "neutral" })).toBeNull();
    for (const text of [st.processing, st.transfer, st.waitAct, st.waitMasterBank]) {
      expect(quietChip({ text, tone: "neutral" })).toEqual({ text, tone: "neutral" });
    }
  });
});
