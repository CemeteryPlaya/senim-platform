import { describe, expect, it } from "vitest";
import { brand } from "@/config/brand";
import { ru } from "@/i18n/ru";
import { formatDateTime, formatDays, formatMonths } from "@/features/format/format";
import { formatMoney } from "@/kit";
import type { NextAction } from "@/modules/deal-core";
import type { MoneyBlock, MoneyView } from "@/modules/payments";
import {
  cancelText,
  deliveryView,
  documentRows,
  HISTORY_SHOWN,
  historyView,
  masterMoneyView,
  moneyView,
  nowView,
  buyerPortfolioStep,
  orderRows,
  portfolioStep,
  reportsView,
  reviewRows,
  type HistoryEvent,
  type NowInput,
  type NowKind,
} from "./deal-card";

const t = ru.app.deal.card;
const n = t.now;

const base: NowInput = {
  id: "d1",
  side: "CLIENT",
  next: { action: "none", mine: false },
  contractId: "c1",
  actId: "a1",
  payTiyn: 102_000_00n,
  manual: false,
  bank: null,
  plannedReadyAt: null,
  needsPosition: false,
  cancelled: false,
  refundAll: true,
  disputeOutcome: null,
  warrantyUntil: null,
  today: "2026-12-07",
  paidAt: null,
  chatHref: "/chats/o1",
  canDispute: false,
  ecpLeft: false,
};
const now = (action: NextAction, mine: boolean, over: Partial<NowInput> = {}) => nowView({ ...base, next: { action, mine }, ...over });
const pay = { label: n.pay.action(formatMoney(102_000_00n)), href: "/deals/d1/pay" };

/**
 * Таблица «что сейчас» — по строке на каждое значение `next.action` модуля (deal-core/next-step.ts), которое видит
 * покупатель, плюс состояния Review Focus (спор, отмена, возврат, ожидание другой стороны, ожидание подтверждения оплаты,
 * завершена), ручной провайдер, решённый спор и шаги чужих ролей.
 */
const TABLE: { name: string; action: NextAction; mine: boolean; over?: Partial<NowInput>; kind: NowKind; title: string; primary: { label: string; href: string } | null }[] = [
  { name: "подписать оферту", action: "signContract", mine: true, kind: "sign-offer", title: n.signOffer.title, primary: { label: n.signOffer.action, href: "/deals/d1/sign/c1" } },
  { name: "оферты нет — кнопки нет", action: "signContract", mine: true, over: { contractId: null }, kind: "unknown", title: n.unknown.title, primary: null },
  { name: "ждём подпись оферты мастером (другая сторона не подписала)", action: "waitContractSignature", mine: false, kind: "wait-offer", title: n.waitOffer.title, primary: null },
  { name: "оплатить: сумма к оплате в кнопке", action: "pay", mine: true, kind: "pay", title: n.pay.title, primary: pay },
  { name: "оплатить без своей отметки банку — всё равно на экран оплаты (отметка там)", action: "pay", mine: true, over: { bank: { mine: false, other: true } }, kind: "pay", title: n.pay.title, primary: pay },
  { name: "оплата закрыта: нет отметки мастера, своей тоже нет", action: "pay", mine: true, over: { bank: { mine: false, other: false } }, kind: "pay-wait-master", title: n.payWaitMaster.title, primary: null },
  { name: "оплата закрыта: своя отметка дана, ждём мастера", action: "pay", mine: true, over: { bank: { mine: true, other: false } }, kind: "pay-wait-master", title: n.payWaitMaster.titleMineGiven, primary: null },
  { name: "онлайн-оплата ждёт подтверждения банка", action: "waitPaymentConfirmation", mine: false, kind: "pay-pending", title: n.payPending.title, primary: null },
  { name: "ручной провайдер: запрос отправлен, как перевести N ₸ — подскажет поддержка", action: "waitPaymentConfirmation", mine: false, over: { manual: true }, kind: "pay-transfer", title: n.payTransfer.title(formatMoney(102_000_00n)), primary: null },
  { name: "ждём начала работ", action: "waitStart", mine: false, kind: "wait-start", title: n.waitStart.title, primary: null },
  { name: "ждём готовности", action: "waitReady", mine: false, kind: "wait-ready", title: n.waitReady.title, primary: null },
  { name: "принять мебель (акт)", action: "signAct", mine: true, kind: "accept", title: n.accept.title, primary: { label: n.accept.action, href: "/deals/d1/sign/a1" } },
  { name: "акта нет — кнопки нет", action: "signAct", mine: true, over: { actId: null }, kind: "unknown", title: n.unknown.title, primary: null },
  { name: "ждём подпись акта мастером", action: "waitMasterActSignature", mine: false, kind: "wait-act", title: n.waitAct.title, primary: null },
  { name: "банк проводит выплату", action: "waitPayout", mine: false, kind: "wait-payout", title: n.waitPayout.title, primary: null },
  { name: "банк возвращает деньги целиком (отмена после оплаты)", action: "waitRefund", mine: false, kind: "wait-refund", title: n.waitRefund.title, primary: null },
  { name: "деньги уходят частями без решения спора в данных", action: "waitRefund", mine: false, over: { refundAll: false }, kind: "wait-settlement", title: n.waitSettlement.title, primary: null },
  { name: "открыт спор: без главной кнопки", action: "waitDispute", mine: false, kind: "dispute", title: n.dispute.title, primary: null },
  { name: "спор открыл мастер, моей позиции нет — мой шаг", action: "waitDispute", mine: false, over: { needsPosition: true }, kind: "dispute", title: n.disputeMine.title, primary: { label: n.dispute.position, href: "/deals/d1/dispute" } },
  { name: "отменена до оплаты, отзыв можно оставить: сначала — что отменена", action: "leaveReview", mine: true, over: { cancelled: true }, kind: "cancelled", title: n.cancelled.title, primary: { label: n.review.action, href: "/deals/d1/review" } },
  { name: "оставить отзыв", action: "leaveReview", mine: true, kind: "review", title: n.review.title, primary: { label: n.review.action, href: "/deals/d1/review" } },
  { name: "сделка завершена", action: "done", mine: false, kind: "done", title: n.done.title, primary: null },
  { name: "отменена", action: "cancelled", mine: false, kind: "cancelled", title: n.cancelled.title, primary: null },
  { name: "возвращена", action: "refunded", mine: false, kind: "refunded", title: n.refunded.title, primary: null },
  // Решённый спор.
  { name: "спор решён разделом: банк делит деньги", action: "waitRefund", mine: false, over: { refundAll: false, disputeOutcome: "PARTIAL_SPLIT" }, kind: "dispute-split", title: n.disputeSplit.title, primary: null },
  { name: "спор решён разделом: деньги разделены", action: "done", mine: false, over: { disputeOutcome: "PARTIAL_SPLIT" }, kind: "dispute-split", title: n.disputeSplit.title, primary: null },
  { name: "спор решён разделом: отзыв остаётся главным действием", action: "leaveReview", mine: true, over: { disputeOutcome: "PARTIAL_SPLIT" }, kind: "dispute-split", title: n.disputeSplit.title, primary: { label: n.review.action, href: "/deals/d1/review" } },
  { name: "спор решён, вся цена мастеру: банк переводит", action: "waitRefund", mine: false, over: { refundAll: false, disputeOutcome: "FULL_PAYOUT" }, kind: "dispute-split", title: "Спор решён: оплата — мастеру", primary: null },
  { name: "спор решён, вся цена мастеру: отзыв остаётся главным действием", action: "leaveReview", mine: true, over: { disputeOutcome: "FULL_PAYOUT" }, kind: "dispute-split", title: n.disputePayout.title, primary: { label: n.review.action, href: "/deals/d1/review" } },
  { name: "спор решён возвратом: деньги возвращаются", action: "waitRefund", mine: false, over: { disputeOutcome: "FULL_REFUND" }, kind: "dispute-refund", title: n.disputeRefund.pending, primary: null },
  { name: "спор решён возвратом: деньги вернулись", action: "refunded", mine: false, over: { disputeOutcome: "FULL_REFUND" }, kind: "dispute-refund", title: n.disputeRefund.done, primary: null },
  { name: "спор решён возвратом: отзыв остаётся главным действием", action: "leaveReview", mine: true, over: { disputeOutcome: "FULL_REFUND" }, kind: "dispute-refund", title: n.disputeRefund.done, primary: { label: n.review.action, href: "/deals/d1/review" } },
  { name: "спор решён «продолжить»: обычная строка", action: "waitReady", mine: false, over: { disputeOutcome: "CONTINUE" }, kind: "wait-ready", title: n.waitReady.title, primary: null },
  // Шаги мастера и оператора: покупателю модуль их не отдаёт; если вдруг — без кнопки.
  ...(["waitPayment", "startWork", "submitReady", "signActEcp", "waitAct", "resolveDispute", "none"] as const).map((action) => ({
    name: `чужой шаг ${action}`,
    action,
    mine: action !== "waitPayment" && action !== "waitAct" && action !== "none",
    kind: "unknown" as const,
    title: n.unknown.title,
    primary: null,
  })),
];

describe("nowView: таблица «что сейчас» покупателя", () => {
  it.each(TABLE)("$name", ({ action, mine, over, kind, title, primary }) => {
    const view = nowView({ ...base, next: { action, mine }, ...over });
    expect(view.kind).toBe(kind);
    expect(view.title).toBe(title);
    expect(view.primary).toEqual(primary);
  });

  it("таблица покрывает каждое действие модуля", () => {
    const all: NextAction[] = [
      "signContract", "waitContractSignature", "pay", "waitPayment", "waitPaymentConfirmation", "startWork", "waitStart", "submitReady", "waitReady",
      "signAct", "signActEcp", "waitAct", "waitMasterActSignature", "waitPayout", "waitRefund", "waitDispute", "resolveDispute", "leaveReview", "done",
      "cancelled", "refunded", "none",
    ];
    expect(new Set(TABLE.map((r) => r.action))).toEqual(new Set(all));
  });

  it("главная кнопка — только у своего шага: чужой signContract/pay/signAct/leaveReview кнопки не даёт", () => {
    for (const action of ["signContract", "pay", "signAct"] as const) expect(now(action, false).primary).toBeNull();
    expect(now("leaveReview", false)).toMatchObject({ kind: "done", primary: null });
  });

  it("ручной провайдер: «Запрос отправлен», как перевести — подскажет поддержка (ссылка на почту); передумал — напишет, запрос снимут; дальше — банк подтвердит", () => {
    const view = now("waitPaymentConfirmation", false, { manual: true });
    expect(view.title).toBe(`Запрос отправлен. Поддержка подскажет, как перевести ${formatMoney(102_000_00n)}`);
    expect(view.body).toBe("Если передумаете, напишите в поддержку: мы снимем запрос, и сделку можно будет отменить. Если вы уже отправили перевод, скажите об этом.");
    expect(view).toMatchObject({ next: n.payTransfer.next, body: n.payTransfer.body, link: { label: n.payTransfer.support, href: `mailto:${brand.support.email}` } });
    expect(view.link?.label).toContain(brand.support.email);
    // Реквизитов в оферте нет, вид партнёра не утверждается: ни «реквизитов из оферты», ни нового «счёта в банке».
    expect(JSON.stringify(view)).not.toMatch(/реквизитам из оферты|сч[её]т сделки в банке/);
    expect(JSON.stringify(view)).not.toContain("не нужно");
    expect(now("waitPaymentConfirmation", false).body).toBe(n.payPending.body);
  });

  it("оплата закрыта до согласия мастера: своего согласия нет — второстепенная ссылка «Дать своё согласие заранее» на экран оплаты, не главное действие; дано — ссылки нет", () => {
    const open = now("pay", true, { bank: { mine: false, other: false } });
    expect(open.primary).toBeNull();
    expect(open.link).toEqual({ label: n.payWaitMaster.ahead, href: "/deals/d1/pay" });
    expect(open.title).toBe(n.payWaitMaster.title);
    const given = now("pay", true, { bank: { mine: true, other: false } });
    expect(given.link).toBeNull();
    expect(given.primary).toBeNull();
    expect(given.title).toBe("Ваше согласие дано, ждём мастера");
    // Мастер согласие дал — это уже обычная оплата без ссылки.
    expect(now("pay", true, { bank: { mine: false, other: true } })).toMatchObject({ kind: "pay", link: null });
  });

  it("решённый спор разделом: текст по деньгам — идёт или завершено", () => {
    expect(now("waitRefund", false, { disputeOutcome: "PARTIAL_SPLIT", refundAll: false }).body).toBe(n.disputeSplit.pending);
    expect(now("done", false, { disputeOutcome: "PARTIAL_SPLIT" }).body).toBe(n.disputeSplit.done);
    expect(now("waitRefund", false, { disputeOutcome: "FULL_PAYOUT", refundAll: false }).body).toBe(n.disputePayout.pending);
    expect(now("done", false, { disputeOutcome: "FULL_PAYOUT" }).body).toBe(n.disputePayout.done);
    expect(now("refunded", false, { disputeOutcome: "FULL_REFUND" }).body).toBe(n.disputeRefund.bodyDone);
    expect(now("waitRefund", false, { disputeOutcome: "FULL_REFUND" }).body).toBe(n.disputeRefund.body);
  });

  it("ждём готовности: ожидаемая дата, когда модуль её знает", () => {
    expect(now("waitReady", false, { plannedReadyAt: new Date("2026-12-20T10:00:00Z") }).body).toBe(n.waitReady.readyBy("20 декабря 2026"));
    expect(now("waitReady", false).body).toBe(n.waitReady.body);
  });

  it.each([
    ["в день оплаты", "2026-12-07", false],
    ["на 3-й день", "2026-12-10", false],
    ["на 4-й день", "2026-12-11", true],
    ["через месяц", "2027-01-07", true],
  ])("мастер не начал, %s", (_name, today, late) => {
    // Оплачено 7 декабря в 23:30 по Астане: дни — календарные, а не сутки от оплаты.
    const view = now("waitStart", false, { paidAt: new Date("2026-12-07T18:30:00Z"), today });
    expect(view).toMatchObject({ kind: "wait-start", primary: null });
    if (!late) {
      expect(view).toMatchObject({ title: n.waitStart.title, body: n.waitStart.body, link: null });
      return;
    }
    expect(view.title).toBe("Мастер ещё не начал работу");
    expect(view.body).toMatch(/^Деньги внесены 7 декабря( 2026)?\. Пока мастер не начал, можно отменить сделку — вернётся вся сумма\.$/);
    expect(view.link).toEqual({ label: t.master.write, href: "/chats/o1" });
  });

  it("срок изготовления прошёл — «Срок был …» и «Открыть спор», когда спор открыть можно; в срок и в последний день — прежний текст", () => {
    const plannedReadyAt = new Date("2026-12-21T06:00:00Z");
    const at = (today: string, canDispute = true) => now("waitReady", false, { plannedReadyAt, today, canDispute });
    for (const today of ["2026-12-10", "2026-12-21"]) expect(at(today)).toMatchObject({ body: n.waitReady.readyBy("21 декабря 2026"), link: null });
    expect(at("2026-12-22").body).toContain("Срок был 21 декабря");
    expect(at("2026-12-22").body).not.toContain("ничего не требуется");
    expect(at("2026-12-22").link).toEqual({ label: t.actions.dispute, href: "/deals/d1/dispute?new=1" });
    expect(at("2026-12-22", false).body).toContain("Срок был 21 декабря");
    expect(at("2026-12-22", false).link).toEqual({ label: t.master.write, href: "/chats/o1" });
  });

  it("приёмка: «Есть замечания» — ссылкой на спор, только когда его можно открыть", () => {
    expect(now("signAct", true, { canDispute: true }).link).toEqual({ label: "Есть замечания", href: "/deals/d1/dispute?new=1" });
    expect(now("signAct", true).link).toBeNull();
  });

  it("акт подписал только покупатель: спор ещё открыть можно — так и сказано, со ссылкой; нельзя — прежняя строка", () => {
    const view = now("waitMasterActSignature", false, { canDispute: true });
    expect(view.body).toBe("Вы подписали акт приёмки. Заметили недостаток или мастер не подписывает акт? Напишите ему или откройте спор: это можно сделать, пока мастер не подписал акт.");
    expect(view.link).toEqual({ label: t.actions.dispute, href: "/deals/d1/dispute?new=1" });
    expect(now("waitMasterActSignature", false)).toMatchObject({ body: n.waitAct.body, link: null });
  });

  it("подпись — в два шага: до первой сказано об обоих, после подписи от руки — что осталась ЭЦП; кнопка та же", () => {
    const left = "Подпись от руки принята. Осталась электронная подпись (ЭЦП).";
    for (const [action, words] of [["signContract", n.signOffer], ["signAct", n.accept]] as const) {
      expect(now(action, true).body).toContain("в два шага: от руки на экране, затем ЭЦП");
      const view = now(action, true, { ecpLeft: true });
      expect(view.body).toBe(left);
      expect(view.primary).toEqual(now(action, true).primary);
      expect(view.primary?.label).toBe(words.action);
    }
  });

  it("отменена до оплаты: «Заказать мебель снова» — на новую заявку; с предложением отзыва «Деньги не списывались» и ссылка остаются", () => {
    const again = { label: "Заказать мебель снова", href: "/requests/new" };
    expect(now("cancelled", false).link).toEqual(again);
    expect(now("leaveReview", true, { cancelled: true })).toMatchObject({ body: "Деньги не списывались.", link: again });
  });

  it("деньги вернулись: «Заказать мебель снова»; работа сделана и оплачена — ссылки нет", () => {
    const again = { label: "Заказать мебель снова", href: "/requests/new" };
    expect(now("refunded", false).link).toEqual(again);
    expect(now("leaveReview", true, { refundAll: true }).link).toEqual(again);
    expect(now("leaveReview", true, { refundAll: false }).link).toBeNull();
  });

  it("гарантия действует: «Сделка завершена» и «Оставьте отзыв» говорят, до какой даты, и ведут в чат; главное действие прежнее", () => {
    // Последний день гарантии — 7 декабря: в этот день она ещё действует.
    const warrantyUntil = new Date("2026-12-06T19:00:00Z");
    const about = { next: "Гарантия мастера — до 7 декабря 2026", link: { label: "Написать мастеру о гарантии", href: "/chats/o1" } };
    expect(now("done", false, { warrantyUntil, refundAll: false })).toMatchObject({ kind: "done", title: n.done.title, body: n.done.body, primary: null, ...about });
    expect(now("leaveReview", false, { warrantyUntil, refundAll: false })).toMatchObject({ kind: "done", primary: null, ...about });
    expect(now("leaveReview", true, { warrantyUntil, refundAll: false })).toMatchObject({ kind: "review", primary: { label: n.review.action, href: "/deals/d1/review" }, ...about });
  });

  it.each([
    ["истекла вчера", new Date("2026-12-05T19:00:00Z")],
    ["нет (мебель не принята или срок ноль)", null],
  ])("гарантия %s — ни даты, ни ссылки", (_name, warrantyUntil) => {
    for (const [action, mine] of [["done", false], ["leaveReview", true]] as const) {
      const view = now(action, mine, { warrantyUntil, refundAll: false });
      expect(view.link).toBeNull();
      expect(view.next).toBeUndefined();
    }
  });

  it("гарантия — только покупателю: мастеру писать мастеру не нужно", () => {
    const view = now("done", false, { side: "EXECUTOR", warrantyUntil: new Date("2027-12-06T19:00:00Z") });
    expect(view.link).toBeNull();
    expect(view.next).toBeUndefined();
  });

  it("спор: ждут мою позицию — «Мастер открыл спор» и кнопка без второй ссылки; не ждут — «Посмотреть спор»", () => {
    const mine = now("waitDispute", false, { needsPosition: true });
    expect(mine).toMatchObject({ title: "Мастер открыл спор", link: null });
    expect(mine.body).toContain("Напишите свою позицию");
    expect(now("waitDispute", false).link).toEqual({ label: "Посмотреть спор", href: "/deals/d1/dispute" });
  });

  it("решённый спор: из «Сейчас» — ссылка на решение оператора", () => {
    const decision = { label: "Решение оператора", href: "/deals/d1/dispute" };
    expect(now("waitRefund", false, { disputeOutcome: "PARTIAL_SPLIT", refundAll: false }).link).toEqual(decision);
    expect(now("leaveReview", true, { disputeOutcome: "PARTIAL_SPLIT" }).link).toEqual(decision);
    expect(now("refunded", false, { disputeOutcome: "FULL_REFUND" }).link).toEqual(decision);
    expect(now("leaveReview", true, { disputeOutcome: "FULL_REFUND" })).toMatchObject({ body: n.disputeRefund.bodyDone, link: decision });
  });

  it("id в адресах экранируется", () => {
    expect(nowView({ ...base, id: "a/b", next: { action: "pay", mine: true } }).primary?.href).toBe("/deals/a%2Fb/pay");
  });
});

const snapshot = { priceTiyn: 100_000_00n, buyerTotalTiyn: 100_000_00n };
const estimate = { priceTiyn: 100_000_00n, extraTiyn: 0n, totalTiyn: 100_000_00n };
/** Блок денег журнала; пометка тестового платежа включена нарочно — экран её не показывает. */
const block = (view: MoneyView, bankBalanceTiyn = 0n): MoneyBlock => ({ ...view, bankBalanceTiyn, isTest: true });
const money = (b: MoneyBlock, manual = false) => moneyView({ block: b, estimate, snapshot, manual });
const reservedAt = new Date("2026-11-14T10:00:00Z");

describe("moneyView: блок денег из журнала", () => {
  it("до оплаты: «К оплате» — итог сметы, строки цены и итога (с пояснением), без доплат; тон без зелёного", () => {
    const v = money(block({ kind: "awaiting", payment: "none" }));
    expect(v).toMatchObject({ tone: "awaiting", title: t.money.awaiting.title, amount: 100_000_00n, note: t.money.awaiting.note });
    expect(v.rows).toEqual([
      { label: "Цена по оферте", amount: 100_000_00n },
      { label: t.money.total, amount: 100_000_00n, total: true, explain: true },
    ]);
  });

  it("ручной провайдер, запрос снят оператором: не «Оплата не прошла», а «Запрос на перевод снят»", () => {
    const note = money(block({ kind: "awaiting", payment: "FAILED" }), true).note;
    expect(note).toBe("Запрос на перевод снят. Его можно отправить ещё раз или отменить сделку.");
  });

  it("оплата в обработке: онлайн — «Оплата в обработке», ручной провайдер — «Запрос отправлен»; не прошла — своё", () => {
    expect(money(block({ kind: "awaiting", payment: "PENDING" }))).toMatchObject({ tone: "awaiting", title: t.money.pending.title, amount: 100_000_00n });
    expect(money(block({ kind: "awaiting", payment: "PENDING" }), true)).toMatchObject({ title: t.money.transfer.title, note: t.money.transfer.note, amount: 100_000_00n });
    expect(money(block({ kind: "awaiting", payment: "FAILED" }))).toMatchObject({ tone: "awaiting", title: t.money.failed.title, note: t.money.failed.note });
  });

  it("под защитой: единственный зелёный тон, сумма — зарезервированная; под блоком — только дата резерва (номер операции — в истории денег)", () => {
    const v = money(block({ kind: "protected", amountTiyn: 102_000_00n, reservedAt, operationRef: "X-1" }));
    expect(v).toMatchObject({ tone: "protected", title: "Деньги в банке под защитой", amount: 102_000_00n });
    expect(v.rows).toEqual([{ label: "Цена по оферте", amount: 100_000_00n, explain: true }]);
    expect(v.proof).toBe(t.money.reservedAt("14 ноября 2026"));
    expect(money(block({ kind: "protected", amountTiyn: 1n, reservedAt, operationRef: null })).proof).toBe(t.money.reservedAt("14 ноября 2026"));
  });

  it("спор: выплата приостановлена, сумма — остаток в банке", () => {
    const v = money(block({ kind: "frozen", amountTiyn: 96_000_00n, frozenAt: new Date() }, 102_000_00n));
    expect(v).toMatchObject({ tone: "frozen", title: t.money.frozen.title, amount: 102_000_00n });
  });

  it("выплата: главная сумма — сколько заплатил покупатель по журналу (не по снимку оферты)", () => {
    const done = { kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 2_000_00n, refundedTiyn: 0n, settled: true, completedAt: new Date() } as const;
    expect(money(block({ ...done, paidTiyn: 103_500_00n })).amount).toBe(103_500_00n);
    // Оплаты в журнале нет (не бывает при выплате) — запасной вариант, снимок оферты.
    expect(money(block(done)).amount).toBe(100_000_00n);
  });

  it("выплата: выплаты мастеру с гарантией на экране нет", () => {
    const pending = money(block({ kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 2_000_00n, refundedTiyn: 0n, settled: false, completedAt: null, paidTiyn: 102_000_00n }));
    expect(pending).toMatchObject({ tone: "completed", title: t.money.completed.title, amount: 102_000_00n, note: t.money.completed.pending });
    expect(pending.rows).toEqual([{ label: "Цена по оферте", amount: 100_000_00n, explain: true }]);
    expect(pending.rows.some((r) => r.amount === 96_000_00n)).toBe(false);
    expect(money(block({ kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 2_000_00n, refundedTiyn: 0n, settled: true, completedAt: new Date() })).note).toBe(
      t.money.completed.done,
    );
  });

  it("раздел по спору: «Возвращено вам» строкой, текст о части оплаты мастеру", () => {
    const split = money(block({ kind: "completed", paidToMasterTiyn: 48_000_00n, protectionTiyn: 1_000_00n, refundedTiyn: 51_000_00n, settled: true, completedAt: new Date(), paidTiyn: 102_000_00n }));
    expect(split).toMatchObject({ amount: 102_000_00n, note: t.money.completed.splitDone });
    expect(split.rows.at(-1)).toEqual({ label: "Возвращено вам", amount: 51_000_00n });
    // Банк ещё возвращает: «Возвращено» было бы неправдой.
    const pending = money(block({ kind: "completed", paidToMasterTiyn: 48_000_00n, protectionTiyn: 1_000_00n, refundedTiyn: 51_000_00n, settled: false, completedAt: null }));
    expect(pending.note).toBe(t.money.completed.splitPending);
    expect(pending.rows.at(-1)).toEqual({ label: "Вернётся вам", amount: 51_000_00n });
  });

  it("возврат: сумма возврата; идёт — «Возвращается вам», завершён — «Возвращено вам»", () => {
    expect(money(block({ kind: "refunded", amountTiyn: 102_000_00n, settled: false, refundedAt: null }))).toMatchObject({ tone: "refunded", title: t.money.refunded.pending, amount: 102_000_00n });
    expect(money(block({ kind: "refunded", amountTiyn: 102_000_00n, settled: true, refundedAt: new Date() })).title).toBe("Возвращено вам");
  });

  it("история денег: операции есть с первой попытки оплаты; до неё — нет (ссылки на пустой экран не будет)", () => {
    expect(money(block({ kind: "awaiting", payment: "none" })).operations).toBe(false);
    expect(money(block({ kind: "awaiting", payment: "PENDING" })).operations).toBe(true);
    expect(money(block({ kind: "awaiting", payment: "FAILED" })).operations).toBe(true);
    expect(money(block({ kind: "protected", amountTiyn: 1n, reservedAt, operationRef: null })).operations).toBe(true);
  });

  it("«Что это?» по факту: до приёмки — деньги в банке, после — оплата мастеру (не «деньги лежат в банке»)", () => {
    expect(money(block({ kind: "protected", amountTiyn: 1n, reservedAt, operationRef: null })).explain).toEqual({ title: t.money.explain.title, body: t.money.explain.body });
    const completed = { kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 0n, refundedTiyn: 0n, completedAt: null } as const;
    expect(money(block({ ...completed, settled: false })).explain).toEqual(t.money.explain.paying);
    expect(money(block({ ...completed, settled: true })).explain).toEqual(t.money.explain.paid);
    expect(JSON.stringify(money(block({ ...completed, settled: true })).explain)).not.toContain("лежат в банке");
    // Вся цена — мастеру по решению спора: приёмки не было, и «вы приняли мебель» — неправда.
    const byDispute = (settled: boolean) => moneyView({ block: block({ ...completed, settled }), estimate, snapshot, outcome: "FULL_PAYOUT" }).explain?.body;
    expect(byDispute(false)).toContain("Оператор решил спор: оплата переводится мастеру.");
    expect(byDispute(true)).toContain("Оператор решил спор: оплата переведена мастеру.");
  });

  it("пометки тестового платежа нет ни в одном тексте", () => {
    const blocks = [
      block({ kind: "awaiting", payment: "none" }),
      block({ kind: "protected", amountTiyn: 1n, reservedAt, operationRef: null }),
      block({ kind: "refunded", amountTiyn: 1n, settled: true, refundedAt: new Date() }),
    ];
    for (const b of blocks) expect(JSON.stringify(money(b), (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v))).not.toMatch(/тестов/i);
  });
});

describe("moneyView на карточке: одна сумма, без строк-повторов (ADR-015: покупатель платит ровно цену)", () => {
  const card = (b: MoneyBlock, manual = false) => moneyView({ block: b, estimate, snapshot, manual }, "card");
  it("«без доплат» словами в заголовке во всех состояниях до оплаты: ждём, в обработке, перевод, не прошла; состояние — в примечании", () => {
    const states = [
      card(block({ kind: "awaiting", payment: "none" })),
      card(block({ kind: "awaiting", payment: "PENDING" })),
      card(block({ kind: "awaiting", payment: "PENDING" }), true),
      card(block({ kind: "awaiting", payment: "FAILED" })),
    ];
    for (const v of states) expect(v.title).toContain("без доплат");
    expect(states[1]?.note).toContain("Оплата в обработке");
    expect(states[3]?.note).toContain("Оплата не прошла");
  });
  it("до оплаты и перевод: «К оплате, без доплат» крупной суммой, строк нет; «Что это?» — в конце примечания", () => {
    const v = card(block({ kind: "awaiting", payment: "none" }));
    expect(v).toMatchObject({ tone: "awaiting", title: "К оплате, без доплат", amount: 100_000_00n, note: t.money.awaiting.note, explain: { title: t.money.explain.title, body: t.money.explain.body } });
    expect(v.rows).toEqual([]);
    expect(card(block({ kind: "awaiting", payment: "PENDING" }), true)).toMatchObject({ title: "К оплате, без доплат", note: t.money.transfer.note, rows: [] });
  });

  it("под защитой: сумма, кто и когда получит деньги, «Что это?»; ни строки «Цена по оферте», ни даты резерва", () => {
    const v = card(block({ kind: "protected", amountTiyn: 100_000_00n, reservedAt, operationRef: null }));
    expect(v).toMatchObject({ tone: "protected", title: t.money.protected.title, amount: 100_000_00n, note: "Мастер получит их, когда вы примете мебель." });
    expect(v.rows).toEqual([]);
    expect(v.explain).toBeDefined();
    expect(v.proof).toBeUndefined();
  });

  it("спор: только заголовок и сумма — без примечания и «Что это?»", () => {
    const v = card(block({ kind: "frozen", amountTiyn: 96_000_00n, frozenAt: new Date() }, 100_000_00n));
    expect(v).toMatchObject({ tone: "frozen", title: t.money.frozen.title, amount: 100_000_00n, rows: [] });
    expect(v.note).toBeUndefined();
    expect(v.explain).toBeUndefined();
  });

  it("после выплаты: сумма и что с оплатой мастера; без «Цены по оферте» и «Что это?»; раздел по спору — «Возвращено вам» строкой", () => {
    const done = card(block({ kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 0n, refundedTiyn: 0n, settled: true, completedAt: new Date(), paidTiyn: 100_000_00n }));
    expect(done).toMatchObject({ title: t.money.completed.title, amount: 100_000_00n, note: t.money.completed.done, rows: [] });
    expect(done.explain).toBeUndefined();
    const split = card(block({ kind: "completed", paidToMasterTiyn: 48_000_00n, protectionTiyn: 0n, refundedTiyn: 52_000_00n, settled: true, completedAt: new Date(), paidTiyn: 100_000_00n }));
    expect(split.rows).toEqual([{ label: t.money.refundedRow, amount: 52_000_00n }]);
  });
});

describe("cancelText: последствия отмены по факту cancelDeal", () => {
  const protectedBlock = block({ kind: "protected", amountTiyn: 102_000_00n, reservedAt, operationRef: null });
  const awaitingBlock = block({ kind: "awaiting", payment: "none" });
  it("до оплаты — денег не было", () => {
    expect(cancelText({ side: "CLIENT", canCancel: true, status: "CREATED", block: awaitingBlock, manual: false })).toBe("Сделка будет отменена. Деньги не списывались. Заявка тоже закроется.");
  });
  it("после онлайн-оплаты — вся зарезервированная сумма вернётся на карту, включая защиту", () => {
    expect(cancelText({ side: "CLIENT", canCancel: true, status: "PAID_HOLD", block: protectedBlock, manual: false })).toBe(
      `Сделка будет отменена, ${formatMoney(102_000_00n)} вернутся на вашу карту. Заявка тоже закроется.`,
    );
  });
  it("после перевода по реквизитам — «вернутся вам», не «на карту»", () => {
    expect(cancelText({ side: "CLIENT", canCancel: true, status: "PAID_HOLD", block: protectedBlock, manual: true })).toBe(
      `Сделка будет отменена, ${formatMoney(102_000_00n)} вернутся вам. Заявка тоже закроется.`,
    );
  });
  it("отмена недоступна — пункта нет", () => {
    expect(cancelText({ side: "CLIENT", canCancel: false, status: "CREATED", block: awaitingBlock, manual: false })).toBeNull();
    expect(cancelText({ side: "CLIENT", canCancel: true, status: "IN_PROGRESS", block: protectedBlock, manual: false })).toBeNull();
  });
});

describe("заказ", () => {
  const master = (address: string | null, signed = true, location: { lat: number; lng: number } | null = null) => ({ side: "EXECUTOR" as const, signed, address, location });
  const buyer = (address: string | null, addressHref: string | null = "/deals/d1/address", location: { lat: number; lng: number } | null = null) => ({ side: "CLIENT" as const, address, location, addressHref });
  const order = { city: "Астана", place: master(null, false), plannedReadyAt: null, durationDays: 30, warrantyMonths: 12, warrantyUntil: null, readyShownInNow: false };
  it("адрес мастеру: ссылки на карты — по точке заказа, а без точки — поиск по адресу", () => {
    const withPoint = orderRows({ ...order, place: master("Астана, Абая 1", true, { lat: 51.1, lng: 71.4 }) }).find((r) => r.map);
    expect(withPoint?.map).toEqual({ point: { lat: 51.1, lng: 71.4 }, address: "Астана, Абая 1" });
    expect(orderRows({ ...order, place: master("Астана, Абая 1") }).find((r) => r.map)?.map).toEqual({ point: null, address: "Астана, Абая 1" });
    expect(orderRows(order).some((r) => r.map)).toBe(false);
  });
  it("до оферты: город, срок в днях, гарантия — без «Что делаем» (это заголовок экрана); строки адреса у мастера нет", () => {
    expect(orderRows(order).map((r) => r.label)).toEqual([t.order.city, t.order.duration, t.order.warranty]);
    // Адрес до оферты мастеру не показывается, даже если его передали.
    expect(orderRows({ ...order, place: master("ул. Абая, 1", false) }).map((r) => r.label)).toEqual([t.order.city, t.order.duration, t.order.warranty]);
  });
  it("с плановой датой: только дата готовности (без срока в днях); даты оферты нет — она в «Истории»", () => {
    const rows = orderRows({ ...order, plannedReadyAt: new Date("2026-12-20T10:00:00Z") });
    expect(rows.map((r) => r.label)).toEqual([t.order.city, t.order.readyBy, t.order.warranty]);
    expect(rows[1]?.value).toBe("20 декабря 2026");
  });
  it("работа не начата: срок — с начала работы; приёмки нет — гарантия месяцами, принято — «до …»", () => {
    expect(orderRows(order).find((r) => r.label === t.order.duration)?.value).toBe(`${formatDays(30)} с начала работы`);
    expect(orderRows(order).at(-1)).toEqual({ label: t.order.warranty, value: formatMonths(12) });
    expect(orderRows({ ...order, warrantyUntil: new Date("2027-12-06T19:00:00Z") }).at(-1)).toEqual({ label: "Гарантия на мебель", value: "до 7 декабря 2027" });
  });
  it("дату уже назвала карточка «Сейчас» — здесь не повторяется", () => {
    const rows = orderRows({ ...order, plannedReadyAt: new Date("2026-12-20T10:00:00Z"), readyShownInNow: true });
    expect(rows.map((r) => r.label)).not.toContain(t.order.readyBy);
    expect(rows.map((r) => r.label)).not.toContain(t.order.duration);
  });
  it("покупатель без адреса: город и «Адрес: Не указан» со ссылкой «Указать адрес»; сделка окончена — без ссылки", () => {
    const rows = orderRows({ ...order, place: buyer(null) });
    expect(rows.slice(0, 2)).toEqual([
      { label: t.order.city, value: "Астана" },
      { label: t.order.address, value: t.order.addressNone, link: { label: t.order.addressAdd, href: "/deals/d1/address" } },
    ]);
    expect(orderRows({ ...order, place: buyer(null, null) })[1]).toEqual({ label: t.order.address, value: t.order.addressNone });
  });
  it("покупатель с адресом: адрес вместо города, ссылки на карты и «Изменить»; сделка окончена — без «Изменить»", () => {
    const [row, ...rest] = orderRows({ ...order, place: buyer("ул. Достык, 5", "/deals/d1/address", { lat: 51.1, lng: 71.4 }) });
    expect(row).toEqual({ label: t.order.address, value: "ул. Достык, 5", map: { point: { lat: 51.1, lng: 71.4 }, address: "Астана, ул. Достык, 5" }, link: { label: t.order.addressChange, href: "/deals/d1/address" } });
    expect(rest.map((r) => r.label)).toEqual([t.order.duration, t.order.warranty]);
    expect(orderRows({ ...order, place: buyer("ул. Достык, 5", null) })[0]?.link).toBeUndefined();
  });
});

describe("отзыв", () => {
  it("нет отзыва — блока нет; есть — оценка «N из 5», текст (если есть), дата", () => {
    expect(reviewRows(null)).toBeNull();
    const at = new Date("2026-11-14T10:00:00Z");
    expect(reviewRows({ rating: 4, text: "Хорошо", createdAt: at })).toEqual([
      { label: t.review.rating, value: "4 из 5", stacked: false },
      { label: t.review.text, value: "Хорошо", stacked: true },
      { label: t.review.date, value: "14 ноября 2026", stacked: false },
    ]);
    expect(reviewRows({ rating: 5, text: null, createdAt: at })?.map((r) => r.label)).toEqual([t.review.rating, t.review.date]);
  });
});

describe("документы", () => {
  it("название с номером; статус по роду документа; «Ждёт вашей подписи»; выписка — без подписи", () => {
    const rows = documentRows([
      { id: "c1", kind: "CONTRACT", number: "Д-1", status: "SIGNED", pdfUrl: "/api/documents/c1/pdf", signable: true, canSign: { hand: false, ecp: false } },
      { id: "c2", kind: "CONTRACT", number: "Д-2", status: "SIGNING", pdfUrl: "/api/documents/c2/pdf", signable: true, canSign: { hand: true, ecp: false } },
      { id: "a1", kind: "ACCEPTANCE_ACT", number: "А-1", status: "SIGNED", pdfUrl: "/api/documents/a1/pdf", signable: true, canSign: { hand: false, ecp: false } },
      { id: "a2", kind: "ACCEPTANCE_ACT", number: "А-2", status: "SIGNING", pdfUrl: "/api/documents/a2/pdf", signable: true, canSign: { hand: false, ecp: false } },
      { id: "m1", kind: "MONEY_STATEMENT", number: "В-1", status: "SIGNING", pdfUrl: "/api/documents/m1/pdf", signable: false, canSign: { hand: false, ecp: false } },
    ]);
    expect(rows.map((r) => [r.name, r.status])).toEqual([
      ["Оферта № Д-1", "Подписана"],
      ["Оферта № Д-2", t.documents.yours],
      ["Акт приёмки № А-1", "Подписан"],
      ["Акт приёмки № А-2", "Ждёт подписей"],
      ["Выписка по деньгам № В-1", null],
    ]);
    expect(rows[0]?.href).toBe("/api/documents/c1/pdf");
    expect(rows.map((r) => r.open)).toEqual(["Открыть оферту", "Открыть оферту", "Открыть акт", "Открыть акт", "Открыть выписку"]);
  });

  it.each([
    ["раздел по спору", "PARTIAL_SPLIT", "Не подписан: спор решён оператором"],
    ["вся цена мастеру по спору", "FULL_PAYOUT", "Не подписан: спор решён оператором"],
    ["полный возврат по спору", "FULL_REFUND", "Не подписан: спор решён оператором"],
    ["спор решён «продолжить» — акт ещё ждёт подписей", "CONTINUE", "Ждёт подписей"],
    ["спора не было", null, "Ждёт подписей"],
  ] as const)("неподписанный акт, %s", (_name, outcome, status) => {
    const act = { id: "a", kind: "ACCEPTANCE_ACT" as const, number: "А-1", status: "SIGNING" as const, pdfUrl: "/x", signable: true, canSign: { hand: false, ecp: false } };
    expect(documentRows([act], outcome)[0]?.status).toBe(status);
    // Подписанный акт остаётся «Подписан» при любом исходе.
    expect(documentRows([{ ...act, status: "SIGNED" }], outcome)[0]?.status).toBe("Подписан");
  });
});

/** События в порядке журнала модуля (seq), время — по порядку. */
const events = (list: [action: string, actor: string][]): HistoryEvent[] =>
  list.map(([action, actorRole], i) => ({ id: `e${i}`, action, actorRole, createdAt: new Date(Date.UTC(2026, 10, 1, 10, i)) }));
const titles = (list: [string, string][], limit = 100) => historyView(events(list), { all: false, limit }, "CLIENT").items.map((i) => i.title);

describe("historyView: события словами покупателя", () => {
  const h = t.history;
  it.each([
    ["deal.created", "SYSTEM", h.created],
    ["deal.signed", "SYSTEM", h.concluded],
    ["deal.paid", "SYSTEM", h.paid],
    ["deal.started", "EXECUTOR", h.started],
    ["deal.ready", "EXECUTOR", h.ready],
    ["deal.accepted", "SYSTEM", h.accepted],
    ["deal.completed", "SYSTEM", h.completed],
    ["dispute.opened", "CLIENT", h.disputeOpened.you],
    ["dispute.opened", "EXECUTOR", h.disputeOpened.master],
    ["dispute.position.submitted", "CLIENT", h.position.you],
    ["dispute.position.submitted", "EXECUTOR", h.position.master],
    ["dispute.resolved", "OPERATOR", h.disputeResolved],
    ["deal.cancelled", "CLIENT", h.cancelled.you],
    ["deal.cancelled", "EXECUTOR", h.cancelled.master],
    ["deal.cancel.requested", "CLIENT", h.cancelRequested],
    ["deal.refunded", "SYSTEM", h.refunded],
    ["review.created", "CLIENT", h.review],
  ])("%s от %s", (action, actor, title) => {
    expect(titles([[action, actor]])).toEqual([title]);
  });

  it.each([
    "document.created",
    "document.superseded",
    "document.signing.started",
    "document.link.created",
    "document.link.opened",
    "document.signed",
    "payment.operation.succeeded",
    "payment.operation.confirmed",
    "payment.operation.retried",
    "deal.payment.requested",
    "chat.closed",
    "chat.reopened",
    "deal.stage",
    // Отчёты с теми же датами — в «Ходе работ»; в «Истории» не повторяются.
    "deal.progress.reported",
    "что-то.новое",
  ])("служебное и неизвестное не показывается: %s", (action) => {
    expect(titles([[action, "SYSTEM"]])).toEqual([]);
  });

  it("подписи: одна строка на сторону и документ; до сдачи работы — оферта, после — акт; свежие сверху", () => {
    const got = titles([
      ["deal.created", "SYSTEM"],
      ["document.hand_signature.added", "CLIENT"],
      ["document.signature.added", "CLIENT"],
      ["document.hand_signature.added", "EXECUTOR"],
      ["document.signature.added", "EXECUTOR"],
      ["deal.signed", "SYSTEM"],
      ["deal.ready", "EXECUTOR"],
      ["document.hand_signature.added", "CLIENT"],
      ["document.signature.added", "CLIENT"],
      ["document.signature.added", "EXECUTOR"],
    ]);
    expect(got).toEqual([
      h.signed.master.act,
      h.signed.you.act,
      h.ready,
      h.concluded,
      h.signed.master.contract,
      h.signed.you.contract,
      h.created,
    ]);
  });

  it("свёрнута до лимита устройства; «Показать всё» — все", () => {
    const list: [string, string][] = Array.from({ length: 7 }, () => ["dispute.resolved", "OPERATOR"]);
    expect(historyView(events(list), { all: false, limit: HISTORY_SHOWN.mobile }, "CLIENT")).toMatchObject({ more: true });
    expect(historyView(events(list), { all: false, limit: HISTORY_SHOWN.mobile }, "CLIENT").items).toHaveLength(3);
    expect(historyView(events(list), { all: false, limit: HISTORY_SHOWN.desktop }, "CLIENT").items).toHaveLength(5);
    expect(historyView(events(list), { all: true, limit: 3 }, "CLIENT")).toMatchObject({ more: false });
    expect(historyView(events(list), { all: true, limit: 3 }, "CLIENT").items).toHaveLength(7);
  });

  it.each(["CLIENT", "EXECUTOR"] as const)("%s: у последнего «Спор решён» — ссылка на решение оператора; у прежних и без решения — нет", (side) => {
    const list: [string, string][] = [
      ["dispute.opened", "CLIENT"],
      ["dispute.resolved", "OPERATOR"],
      ["dispute.opened", "EXECUTOR"],
      ["dispute.resolved", "OPERATOR"],
      ["deal.ready", "EXECUTOR"],
    ];
    const decision = { label: "Решение оператора", href: "/deals/d1/dispute" };
    expect(historyView(events(list), { all: true, limit: 3, decision }, side).items.map((i) => i.link ?? null)).toEqual([null, decision, null, null, null]);
    expect(historyView(events(list), { all: true, limit: 3, decision: null }, side).items.map((i) => i.link ?? null)).toEqual([null, null, null, null, null]);
  });
});

// ─── Сторона мастера ─────────────────────────────────────────────────────────────────────────────────────────────────

const m = ru.app.master.deal;
const mn = m.now;
const master = (action: NextAction, mine: boolean, over: Partial<NowInput> = {}) => nowView({ ...base, side: "EXECUTOR", next: { action, mine }, ...over });

/**
 * Таблица «что сейчас» мастера — по строке на каждое значение `next.action`, которое модуль отдаёт мастеру
 * (deal-core/next-step.ts: подписать оферту с согласием банку, ждать подпись покупателя, ждать оплату, начать работу, сдать
 * работу, подписать акт, ждать покупателя, ждать оплату от банка, спор, завершена, отменена, возвращена), плюс согласие для
 * банка после оферты, оплата у банка, возврат частями, решённый спор и шаги чужих ролей.
 */
const MASTER_TABLE: { name: string; action: NextAction; mine: boolean; over?: Partial<NowInput>; kind: NowKind; title: string; primary: { label: string; href: string } | null }[] = [
  { name: "подписать оферту (согласие для банка — на экране подписи)", action: "signContract", mine: true, kind: "sign-offer", title: mn.signOffer.title, primary: { label: mn.signOffer.action, href: "/deals/d1/sign/c1" } },
  { name: "оферты нет — кнопки нет", action: "signContract", mine: true, over: { contractId: null }, kind: "unknown", title: mn.unknown.title, primary: null },
  { name: "ждём подпись оферты покупателем", action: "waitContractSignature", mine: false, kind: "wait-offer", title: mn.waitOffer.title, primary: null },
  { name: "ждём оплату покупателя", action: "waitPayment", mine: false, kind: "wait-pay", title: mn.waitPay.title, primary: null },
  { name: "ждём оплату: своё согласие для банка дано", action: "waitPayment", mine: false, over: { bank: { mine: true, other: true } }, kind: "wait-pay", title: mn.waitPay.title, primary: null },
  { name: "оферта заключена, своего согласия для банка нет — дать согласие", action: "waitPayment", mine: false, over: { bank: { mine: false, other: true } }, kind: "bank-consent", title: mn.bankConsent.title, primary: { label: mn.bankConsent.action, href: "/deals/d1/sign/c1" } },
  { name: "согласия нет и оферты нет — без кнопки", action: "waitPayment", mine: false, over: { bank: { mine: false, other: false }, contractId: null }, kind: "bank-consent", title: mn.bankConsent.title, primary: null },
  { name: "оплата у банка", action: "waitPaymentConfirmation", mine: false, kind: "pay-pending", title: mn.payPending.title, primary: null },
  { name: "запрос на перевод отправлен, денег ещё нет — ждём оплату", action: "waitPaymentConfirmation", mine: false, over: { manual: true }, kind: "wait-pay", title: mn.waitPay.title, primary: null },
  { name: "начать работу", action: "startWork", mine: true, kind: "start", title: mn.start.title, primary: { label: mn.start.action, href: "/deals/d1/start" } },
  { name: "сдать работу", action: "submitReady", mine: true, kind: "ready", title: mn.ready.title, primary: { label: mn.ready.action, href: "/deals/d1/ready" } },
  { name: "подписать акт ЭЦП", action: "signActEcp", mine: true, kind: "sign-act", title: mn.signAct.title, primary: { label: mn.signAct.action, href: "/deals/d1/sign/a1" } },
  { name: "акта нет — кнопки нет", action: "signActEcp", mine: true, over: { actId: null }, kind: "unknown", title: mn.unknown.title, primary: null },
  { name: "ждём приёмку покупателем", action: "waitAct", mine: false, kind: "wait-act", title: mn.waitAct.title, primary: null },
  { name: "ждём оплату от банка", action: "waitPayout", mine: false, kind: "wait-payout", title: mn.waitPayout.title, primary: null },
  { name: "банк возвращает деньги покупателю", action: "waitRefund", mine: false, kind: "wait-refund", title: mn.waitRefund.title, primary: null },
  { name: "деньги уходят частями без решения спора в данных", action: "waitRefund", mine: false, over: { refundAll: false }, kind: "wait-settlement", title: mn.waitSettlement.title, primary: null },
  { name: "спор", action: "waitDispute", mine: false, kind: "dispute", title: mn.dispute.title, primary: null },
  { name: "завершена", action: "done", mine: false, kind: "done", title: mn.done.title, primary: null },
  { name: "отменена", action: "cancelled", mine: false, kind: "cancelled", title: mn.cancelled.title, primary: null },
  { name: "возвращена", action: "refunded", mine: false, kind: "refunded", title: mn.refunded.title, primary: null },
  // Решённый спор.
  { name: "спор решён разделом: банк делит деньги", action: "waitRefund", mine: false, over: { refundAll: false, disputeOutcome: "PARTIAL_SPLIT" }, kind: "dispute-split", title: mn.disputeSplit.title, primary: null },
  { name: "спор решён разделом: оплата вам проведена", action: "done", mine: false, over: { disputeOutcome: "PARTIAL_SPLIT" }, kind: "dispute-split", title: mn.disputeSplit.title, primary: null },
  { name: "спор решён, вся цена мастеру: банк переводит", action: "waitRefund", mine: false, over: { refundAll: false, disputeOutcome: "FULL_PAYOUT" }, kind: "dispute-split", title: "Спор решён: оплата — вам", primary: null },
  { name: "спор решён возвратом покупателю: идёт", action: "waitRefund", mine: false, over: { disputeOutcome: "FULL_REFUND" }, kind: "dispute-refund", title: mn.disputeRefund.pending, primary: null },
  { name: "спор решён возвратом покупателю: вернулись", action: "refunded", mine: false, over: { disputeOutcome: "FULL_REFUND" }, kind: "dispute-refund", title: mn.disputeRefund.done, primary: null },
  { name: "спор решён «продолжить»: обычная строка", action: "submitReady", mine: true, over: { disputeOutcome: "CONTINUE" }, kind: "ready", title: mn.ready.title, primary: { label: mn.ready.action, href: "/deals/d1/ready" } },
  // Шаги покупателя и оператора: мастеру модуль их не отдаёт; если вдруг — без кнопки.
  ...(["pay", "waitStart", "waitReady", "signAct", "waitMasterActSignature", "leaveReview", "resolveDispute", "none"] as const).map((action) => ({
    name: `чужой шаг ${action}`,
    action,
    mine: action === "pay" || action === "signAct" || action === "leaveReview" || action === "resolveDispute",
    kind: "unknown" as const,
    title: mn.unknown.title,
    primary: null,
  })),
];

describe("nowView: таблица «что сейчас» мастера", () => {
  it.each(MASTER_TABLE)("$name", ({ action, mine, over, kind, title, primary }) => {
    const view = master(action, mine, over);
    expect(view.kind).toBe(kind);
    expect(view.title).toBe(title);
    expect(view.primary).toEqual(primary);
  });

  it("таблица покрывает каждое действие модуля", () => {
    const all: NextAction[] = [
      "signContract", "waitContractSignature", "pay", "waitPayment", "waitPaymentConfirmation", "startWork", "waitStart", "submitReady", "waitReady",
      "signAct", "signActEcp", "waitAct", "waitMasterActSignature", "waitPayout", "waitRefund", "waitDispute", "resolveDispute", "leaveReview", "done",
      "cancelled", "refunded", "none",
    ];
    expect(new Set(MASTER_TABLE.map((r) => r.action))).toEqual(new Set(all));
  });

  it("главная кнопка — только у своего шага: чужой signContract/startWork/submitReady/signActEcp кнопки не даёт", () => {
    for (const action of ["signContract", "startWork", "submitReady", "signActEcp"] as const) expect(master(action, false)).toMatchObject({ kind: "unknown", primary: null });
  });

  it("подпись оферты: без согласия для банка — сначала согласие, с согласием — проверить условия", () => {
    expect(master("signContract", true).body).toBe(mn.signOffer.body);
    expect(master("signContract", true, { bank: { mine: false, other: false } }).body).toBe(mn.signOffer.body);
    expect(master("signContract", true, { bank: { mine: true, other: false } }).body).toBe(mn.signOffer.bodyConsentGiven);
  });

  it("оферта подписана от руки — осталась ЭЦП, и о согласии для банка уже не говорится", () => {
    const view = master("signContract", true, { ecpLeft: true, bank: { mine: true, other: false } });
    expect(view.body).toBe("Подпись от руки принята. Осталась электронная подпись (ЭЦП).");
    expect(view.primary).toEqual({ label: mn.signOffer.action, href: "/deals/d1/sign/c1" });
  });

  it("сдача работы: второстепенная ссылка — отчёт о ходе работ; ожидаемая дата, когда модуль её знает", () => {
    expect(master("submitReady", true).link).toEqual({ label: mn.ready.progress, href: "/deals/d1/progress" });
    expect(master("submitReady", true).body).toBe(mn.ready.body);
    expect(master("submitReady", true, { plannedReadyAt: new Date("2026-12-20T10:00:00Z") }).body).toBe(mn.ready.readyBy("20 декабря 2026"));
  });

  it("спор: ждут мою позицию — «Покупатель открыл спор» и кнопка без второй ссылки; не ждут — «Посмотреть спор»", () => {
    const mine = master("waitDispute", false, { needsPosition: true });
    expect(mine).toMatchObject({ title: "Покупатель открыл спор", primary: { label: mn.dispute.position, href: "/deals/d1/dispute" }, link: null });
    expect(mine.body).toContain("Напишите свою позицию");
    expect(master("waitDispute", false).link).toEqual({ label: "Посмотреть спор", href: "/deals/d1/dispute" });
  });

  it("решённый спор: из «Сейчас» — ссылка на решение оператора", () => {
    const decision = { label: "Решение оператора", href: "/deals/d1/dispute" };
    expect(master("done", false, { disputeOutcome: "PARTIAL_SPLIT" }).link).toEqual(decision);
    expect(master("waitRefund", false, { disputeOutcome: "FULL_REFUND" }).link).toEqual(decision);
  });

  it("покупатель не принимает: «Покупатель молчит?» и «Открыть спор», когда спор открыть можно", () => {
    const view = master("waitAct", false, { canDispute: true });
    expect(view.body).toContain("Покупатель молчит? Напишите ему или откройте спор.");
    expect(view.body).not.toContain("ничего не требуется");
    expect(view.link).toEqual({ label: t.actions.dispute, href: "/deals/d1/dispute?new=1" });
    expect(master("waitAct", false)).toMatchObject({ body: mn.waitAct.body, link: null });
  });

  it("оплата уже у мастера, а банк проводит остальное — «оплата получена», а не «банк переводит»", () => {
    expect(master("waitPayout", false, { paid: true })).toMatchObject({ kind: "wait-payout", title: mn.paid.title, body: mn.paid.body, primary: null });
    expect(master("waitPayout", false, { paid: false }).title).toBe(mn.waitPayout.title);
  });

  it("оферта: что дальше — по тому, подписал ли её покупатель", () => {
    expect(master("signContract", true).next).toBe(mn.signOffer.next);
    expect(master("signContract", true, { buyerSigned: true }).next).toBe(mn.signOffer.nextBuyerSigned);
  });

  it("мастеру — ни «мастер ещё не начал», ни «срок был»: это строки покупателя", () => {
    const late = { today: "2027-02-01", paidAt: new Date("2026-12-07T06:00:00Z"), plannedReadyAt: new Date("2026-12-21T06:00:00Z"), canDispute: true };
    expect(master("startWork", true, late)).toMatchObject({ title: mn.start.title, body: mn.start.body, link: null });
    expect(master("submitReady", true, late).body).toBe(mn.ready.readyBy("21 декабря 2026"));
    expect(master("cancelled", false).link).toBeNull();
  });

  it("решённый спор: текст по деньгам — идёт или завершено", () => {
    expect(master("waitPayout", false, { disputeOutcome: "PARTIAL_SPLIT" }).body).toBe(mn.disputeSplit.pending);
    expect(master("waitPayout", false, { disputeOutcome: "PARTIAL_SPLIT", paid: true }).body).toBe(mn.disputeSplit.paid);
    expect(master("done", false, { disputeOutcome: "PARTIAL_SPLIT" }).body).toBe(mn.disputeSplit.done);
    expect(master("waitRefund", false, { disputeOutcome: "FULL_PAYOUT" }).body).toBe(mn.disputePayout.pending);
    expect(master("waitRefund", false, { disputeOutcome: "FULL_PAYOUT", paid: true }).body).toBe(mn.disputePayout.done);
    expect(master("done", false, { disputeOutcome: "FULL_PAYOUT" }).body).toBe(mn.disputePayout.done);
    expect(master("refunded", false, { disputeOutcome: "FULL_REFUND" }).body).toBe(mn.disputeRefund.bodyDone);
  });

  it("сумм покупателя нет: ни «к оплате», ни защиты сделки — в любой строке", () => {
    for (const row of MASTER_TABLE) {
      const text = JSON.stringify(master(row.action, row.mine, { ...row.over, manual: true }));
      expect(text).not.toContain(formatMoney(102_000_00n));
      expect(text).not.toMatch(/защит[аы] сделки|2\s?%/i);
    }
  });

  it("строки покупателя не меняются от строк мастера: та же сделка глазами покупателя — его таблица", () => {
    expect(nowView({ ...base, next: { action: "signContract", mine: true } }).title).toBe(n.signOffer.title);
    expect(nowView({ ...base, next: { action: "startWork", mine: true } }).kind).toBe("unknown");
    expect(master("pay", true).kind).toBe("unknown");
  });

  it("id в адресах экранируется", () => {
    expect(nowView({ ...base, id: "a/b", side: "EXECUTOR", next: { action: "startWork", mine: true } }).primary?.href).toBe("/deals/a%2Fb/start");
  });
});

describe("cancelText мастера: только до оплаты", () => {
  const awaitingBlock = block({ kind: "awaiting", payment: "none" });
  const protectedBlock = block({ kind: "protected", amountTiyn: 102_000_00n, reservedAt, operationRef: null });
  it("до оплаты — покупатель ещё не платил", () => {
    expect(cancelText({ side: "EXECUTOR", canCancel: true, status: "CREATED", block: awaitingBlock, manual: false })).toBe("Сделка будет отменена. Покупатель ещё не оплатил заказ. Заявка тоже закроется.");
  });
  it("после оплаты мастер не отменяет — текста нет (и суммы покупателя тоже)", () => {
    expect(cancelText({ side: "EXECUTOR", canCancel: true, status: "PAID_HOLD", block: protectedBlock, manual: false })).toBeNull();
    expect(cancelText({ side: "EXECUTOR", canCancel: false, status: "CREATED", block: awaitingBlock, manual: false })).toBeNull();
  });
});

describe("historyView: события словами мастера («Вы» — мастер)", () => {
  const h = m.history;
  const masterTitles = (list: [string, string][]) => historyView(events(list), { all: true, limit: 100 }, "EXECUTOR").items.map((i) => i.title);
  it.each([
    ["deal.created", "SYSTEM", h.created],
    ["deal.signed", "SYSTEM", h.concluded],
    ["deal.paid", "SYSTEM", h.paid],
    ["deal.started", "EXECUTOR", h.started],
    ["deal.ready", "EXECUTOR", h.ready],
    ["deal.accepted", "SYSTEM", h.accepted],
    ["deal.completed", "SYSTEM", h.completed],
    ["dispute.opened", "EXECUTOR", h.disputeOpened.you],
    ["dispute.opened", "CLIENT", h.disputeOpened.other],
    ["dispute.opened", "OPERATOR", h.disputeOpened.unknown],
    ["dispute.position.submitted", "EXECUTOR", h.position.you],
    ["dispute.position.submitted", "CLIENT", h.position.other],
    ["dispute.resolved", "OPERATOR", h.disputeResolved],
    ["deal.cancelled", "EXECUTOR", h.cancelled.you],
    ["deal.cancelled", "CLIENT", h.cancelled.other],
    ["deal.cancelled", "SYSTEM", h.cancelled.unknown],
    ["deal.cancel.requested", "CLIENT", h.cancelRequested],
    ["deal.refunded", "SYSTEM", h.refunded],
    ["review.created", "CLIENT", h.review],
  ])("%s от %s", (action, actor, title) => {
    expect(masterTitles([[action, actor]])).toEqual([title]);
  });

  it("подписи: «Вы» — мастер, другая сторона — «Покупатель»; одна строка на сторону и документ", () => {
    expect(
      masterTitles([
        ["document.hand_signature.added", "CLIENT"],
        ["document.signature.added", "CLIENT"],
        ["document.hand_signature.added", "EXECUTOR"],
        ["document.signature.added", "EXECUTOR"],
        ["deal.ready", "EXECUTOR"],
        ["document.signature.added", "EXECUTOR"],
        ["document.signature.added", "CLIENT"],
      ]),
    ).toEqual([h.signed.other.act, h.signed.you.act, h.ready, h.signed.you.contract, h.signed.other.contract]);
  });

  it("та же история глазами покупателя — его слова («Вы» — покупатель, «Мастер …»)", () => {
    const list: [string, string][] = [
      ["dispute.opened", "EXECUTOR"],
      ["deal.cancelled", "CLIENT"],
    ];
    expect(historyView(events(list), { all: true, limit: 100 }, "CLIENT").items.map((i) => i.title)).toEqual([t.history.cancelled.you, t.history.disputeOpened.master]);
    expect(masterTitles(list)).toEqual([h.cancelled.other, h.disputeOpened.you]);
  });

  it("отчёты о ходе работ в «Истории» мастера не повторяются", () => {
    expect(masterTitles([["deal.started", "EXECUTOR"], ["deal.progress.reported", "EXECUTOR"]])).toEqual([h.started]);
  });
});

describe("masterMoneyView: блок денег мастера из журнала — без сумм покупателя", () => {
  const md = ru.app.masterDeal.card.money;
  // Смета мастера модуля (`partyEstimate("EXECUTOR")`): цена 100 000 ₸, гарантия 4% — 4 000 ₸, «вы получите» — 96 000 ₸.
  const mine = { priceTiyn: 100_000_00n, extraTiyn: 4_000_00n, totalTiyn: 96_000_00n };
  const master = (b: MoneyBlock) => masterMoneyView({ block: b, estimate: mine });
  const offerRows = (youGet: bigint, label: string = md.youGet) => [
    { label: md.price, amount: 100_000_00n },
    { label: md.guarantee, amount: 4_000_00n, explain: true },
    { label, amount: youGet, total: true },
  ];
  /** Суммы покупателя в журнале: оплата с защитой (102 000 ₸) и остаток в банке. Мастеру их видно быть не должно. */
  const BUYER_SUMS = [102_000_00n, 2_000_00n];
  const amounts = (v: ReturnType<typeof master>) => [v.amount, ...v.rows.map((r) => r.amount)];

  // Заголовок называет сумму мастера («Вы получите после приёмки», пока оплаты мастеру нет); состояние — первой фразой пояснения.
  const CASES: { name: string; block: MoneyBlock; tone: string; title: string; amount: bigint; note?: string; total?: string | null }[] = [
    { name: "ждём оплату покупателя", block: block({ kind: "awaiting", payment: "none" }), tone: "awaiting", title: md.youGetAfter, amount: 96_000_00n, note: md.awaiting },
    { name: "оплата обрабатывается", block: block({ kind: "awaiting", payment: "PENDING" }), tone: "awaiting", title: md.youGetAfter, amount: 96_000_00n, note: md.pending },
    { name: "оплата покупателя не прошла", block: block({ kind: "awaiting", payment: "FAILED" }), tone: "awaiting", title: md.youGetAfter, amount: 96_000_00n, note: md.failed },
    {
      name: "деньги покупателя в банке под защитой",
      block: block({ kind: "protected", amountTiyn: 102_000_00n, reservedAt, operationRef: "B-1" }, 102_000_00n),
      tone: "protected",
      title: md.youGetAfter,
      amount: 96_000_00n,
      note: md.protected,
    },
    {
      name: "оплата приостановлена спором",
      block: block({ kind: "frozen", amountTiyn: 102_000_00n, frozenAt: reservedAt }, 102_000_00n),
      tone: "frozen",
      title: md.frozen.title,
      amount: 96_000_00n,
      note: md.frozen.note,
      // Сколько получит мастер, решит оператор: обещания «Вы получите» во время спора нет.
      total: null,
    },
    {
      name: "банк переводит оплату",
      block: block({ kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 2_000_00n, refundedTiyn: 0n, settled: false, completedAt: null, paidTiyn: 102_000_00n }),
      tone: "completed",
      title: md.completed.pending,
      amount: 96_000_00n,
    },
    {
      name: "оплата получена",
      block: block({ kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 2_000_00n, refundedTiyn: 0n, settled: true, completedAt: reservedAt, paidTiyn: 102_000_00n }),
      tone: "completed",
      title: md.completed.done,
      amount: 96_000_00n,
      // Деньги уже у мастера — итоговая строка в прошедшем времени.
      total: "Вы получили",
    },
  ];

  it.each(CASES)("$name: тон, заголовок о сумме мастера, состояние в пояснении; строки — цена, гарантия 4%, «Вы получите»", ({ block: b, tone, title, amount, note, total }) => {
    const v = master(b);
    expect(v).toMatchObject({ tone, title, amount });
    if (note) expect(v.note).toBe(note);
    // Состояние — первой фразой пояснения, а не заголовком: заголовок ни в одном случае не говорит о деньгах покупателя.
    expect(v.title).not.toMatch(/покупател/i);
    expect(v.rows).toEqual(total === null ? offerRows(amount).slice(0, 2) : offerRows(amount, total));
    for (const sum of BUYER_SUMS) expect(amounts(v)).not.toContain(sum);
  });

  it("только «под защитой» — зелёный блок с датой резерва из журнала", () => {
    const tones = CASES.map((c) => master(c.block).tone);
    expect(tones.filter((x) => x === "protected")).toHaveLength(1);
    const held = master(block({ kind: "protected", amountTiyn: 102_000_00n, reservedAt, operationRef: "B-1" }, 102_000_00n));
    expect(held.proof).toBe(md.reservedAt("14 ноября 2026"));
  });

  it("ручной провайдер: запрос отправлен — «после оплаты деньги будут…», а не «банк подтверждает»; снят — «Запрос … снят»", () => {
    const manual = (payment: "PENDING" | "FAILED") => masterMoneyView({ block: block({ kind: "awaiting", payment }), estimate: mine, manual: true });
    expect(manual("PENDING").note).toBe(md.awaiting);
    expect(manual("FAILED").note).toBe("Запрос покупателя на перевод снят: он может отправить его ещё раз или отменить сделку.");
  });

  it("раздел по спору: возвращено покупателю и гарантия — строками из журнала; вместе с частью мастера это цена", () => {
    const split = { kind: "completed", paidToMasterTiyn: 47_000_00n, protectionTiyn: 0n, refundedTiyn: 50_000_00n, completedAt: null } as const;
    const v = master(block({ ...split, platformTiyn: 3_000_00n, settled: true }));
    expect(v.rows).toEqual([
      { label: md.price, amount: 100_000_00n },
      { label: "Возвращено покупателю", amount: 50_000_00n },
      { label: md.guarantee, amount: 3_000_00n },
    ]);
    // Гарантии в журнале нет (часть ещё не создана) — строки нет, сами ничего не считаем. Банк ещё возвращает — не «возвращено».
    expect(master(block({ ...split, settled: false })).rows.map((r) => r.label)).toEqual([md.price, "Вернётся покупателю"]);
  });

  it("раздел сделки со сбором покупателя (до ADR-015): с ценой сумма возврата не сойдётся — только цена, остаток словами", () => {
    const pending = master(block({ kind: "completed", paidToMasterTiyn: 31_999_99n, protectionTiyn: 666_67n, refundedTiyn: 68_000_01n, platformTiyn: 2_000_00n, settled: false, completedAt: null }));
    expect(pending).toMatchObject({ tone: "completed", title: md.completed.splitPending, amount: 31_999_99n, note: md.completed.splitNotePending });
    expect(pending.rows).toEqual([{ label: md.price, amount: 100_000_00n }]);
    expect(amounts(pending)).not.toContain(68_000_01n);
    const done = master(block({ kind: "completed", paidToMasterTiyn: 31_999_99n, protectionTiyn: 666_67n, refundedTiyn: 68_000_01n, settled: true, completedAt: reservedAt }));
    expect(done).toMatchObject({ title: md.completed.splitDone, note: md.completed.splitNote });
  });

  it("оплата уже у мастера, а банк проводит остальное — «Вы получили»; возврат покупателю — ещё «вернётся»", () => {
    const paid = master(block({ kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 0n, refundedTiyn: 0n, settled: false, masterPaid: true, completedAt: null, paidTiyn: 100_000_00n }));
    expect(paid).toMatchObject({ title: md.completed.done, amount: 96_000_00n });
    expect(paid.rows.at(-1)).toEqual({ label: md.youGot, amount: 96_000_00n, total: true });
    expect(paid.explain?.body).toBe(md.explain.paid);
    const split = master(block({ kind: "completed", paidToMasterTiyn: 47_000_00n, protectionTiyn: 0n, refundedTiyn: 50_000_00n, platformTiyn: 3_000_00n, settled: false, masterPaid: true, completedAt: null }));
    expect(split).toMatchObject({ title: md.completed.splitDone, note: md.completed.splitNotePending });
    expect(split.rows.map((r) => r.label)).toContain(md.refundingRow);
  });

  it("возврат покупателю: «Вы получите по этой сделке» — 0 ₸, строка цены, состояние в пояснении; сумма возврата не показывается", () => {
    const pending = master(block({ kind: "refunded", amountTiyn: 102_000_00n, settled: false, refundedAt: null }));
    expect(pending).toMatchObject({ tone: "refunded", title: md.refunded.title, amount: 0n, note: md.refunded.pending });
    expect(pending.rows).toEqual([{ label: md.price, amount: 100_000_00n }]);
    expect(amounts(pending)).not.toContain(102_000_00n);
    expect(master(block({ kind: "refunded", amountTiyn: 102_000_00n, settled: true, refundedAt: reservedAt })).note).toBe(md.refunded.done);
  });

  it("«Что это?» у гарантии — по факту: после приёмки не говорит, что деньги лежат в банке", () => {
    const completed = { kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 0n, refundedTiyn: 0n, completedAt: null, paidTiyn: 100_000_00n } as const;
    expect(master(block({ kind: "protected", amountTiyn: 1n, reservedAt, operationRef: null })).explain?.body).toBe(md.explain.body);
    expect(master(block({ ...completed, settled: false })).explain?.body).toBe(md.explain.paying);
    expect(master(block({ ...completed, settled: true })).explain?.body).toBe(md.explain.paid);
    expect(md.explain.paid).not.toContain("лежат в банке");
    const byDispute = (settled: boolean) => masterMoneyView({ block: block({ ...completed, settled }), estimate: mine, outcome: "FULL_PAYOUT" }).explain?.body;
    expect(byDispute(false)).toBe(md.explain.payingByDispute);
    expect(byDispute(true)).toBe(md.explain.paidByDispute);
  });

  it("карточка: строки — цена и гарантия (6%) без итога «Вы получите» (он — главная сумма); без даты резерва; вернулись — без примечания", () => {
    const card = (b: MoneyBlock) => masterMoneyView({ block: b, estimate: mine }, "card");
    const held = card(block({ kind: "protected", amountTiyn: 102_000_00n, reservedAt, operationRef: "B-1" }, 102_000_00n));
    expect(held).toMatchObject({ title: md.youGetAfter, amount: 96_000_00n, note: md.protected });
    expect(held.rows).toEqual(offerRows(96_000_00n).slice(0, 2));
    expect(held.proof).toBeUndefined();
    const got = card(block({ kind: "completed", paidToMasterTiyn: 96_000_00n, protectionTiyn: 0n, refundedTiyn: 0n, settled: true, completedAt: reservedAt, paidTiyn: 100_000_00n }));
    expect(got.rows.map((r) => r.label)).toEqual([md.price, md.guarantee]);
    expect(card(block({ kind: "refunded", amountTiyn: 102_000_00n, settled: true, refundedAt: reservedAt })).note).toBeUndefined();
    expect(card(block({ kind: "refunded", amountTiyn: 102_000_00n, settled: false, refundedAt: null })).note).toBe(md.refunded.pending);
  });
});

describe("заказ мастера и ход работ", () => {
  const order = { city: "Астана", plannedReadyAt: null, durationDays: 30, warrantyMonths: 12, warrantyUntil: null, readyShownInNow: false };
  it("после оферты: адрес — вместо города; покупатель не указал — город и подсказка уточнить в чате", () => {
    const md = ru.app.masterDeal.card.order;
    const signed = (address: string | null) => ({ ...order, place: { side: "EXECUTOR" as const, signed: true, address, location: null } });
    expect(orderRows(signed("Астана, ул. Абая, 12")).map((r) => r.label)).toEqual([md.address, t.order.duration, t.order.warranty]);
    const missing = orderRows(signed(null));
    expect(missing.map((r) => r.label)).toEqual([t.order.city, md.address, t.order.duration, t.order.warranty]);
    expect(missing[1]).toEqual({ label: md.address, value: md.addressMissing });
  });

  it("отчёты: свежие сверху, без названия — «Отчёт о ходе работ», подписи фото с номером", () => {
    const r = ru.app.deal.card.reports;
    const items = reportsView([
      { id: "r1", title: "  ", text: "Начали", createdAt: new Date("2026-11-10T10:00:00Z"), photos: [{ id: "p1", src: "/f/1" }, { id: "p2", src: "/f/2" }] },
      { id: "r2", title: "Корпус", text: "", createdAt: new Date("2026-11-12T10:00:00Z"), photos: [] },
    ]);
    expect(items.map((i) => i.id)).toEqual(["r2", "r1"]);
    expect(items[1]?.title).toBe(r.untitled);
    expect(items[1]?.photos.map((p) => p.alt)).toEqual([r.photoAlt(r.untitled, 1), r.photoAlt(r.untitled, 2)]);
  });
});

describe("deliveryView: блок «Сдача работы» — фото и место сдачи обеим сторонам", () => {
  const at = new Date("2026-11-20T10:00:00Z");
  const ready = { at, photos: [{ id: "p1", src: "/f/p1" }, { id: "p2", src: "/f/p2" }], marked: true, distanceM: 36, withinRadius: true, radiusM: 500 };

  it("в радиусе: фото с подписью; «у адреса заказа» без метров (они — в акте)", () => {
    const v = deliveryView(ready);
    expect(v?.photos).toEqual([
      { id: "p1", src: "/f/p1", alt: t.delivery.photoAlt(1) },
      { id: "p2", src: "/f/p2", alt: t.delivery.photoAlt(2) },
    ]);
    expect(v?.place).toBe("Сдано у адреса заказа");
    expect(v?.far).toBe(false);
    expect(v?.time).toBe(formatDateTime(at));
  });

  it("дальше радиуса — предупреждение", () => {
    const v = deliveryView({ ...ready, distanceM: 2021, withinRadius: false });
    expect(v?.place).toBe("Сдано в 2021 м от адреса заказа — дальше 500 м");
    expect(v?.far).toBe(true);
  });

  it("место отмечено, а точки адреса нет — не «геолокация недоступна», а «сравнить не с чем»", () => {
    expect(deliveryView({ ...ready, distanceM: null, withinRadius: null })).toMatchObject({ place: "Место отмечено. Сравнить не с чем: у адреса нет точки на карте", far: false });
  });

  it("мастер место не отметил — так и сказано, без догадки о причине; не сдано — блока нет", () => {
    expect(deliveryView({ ...ready, marked: false, distanceM: null, withinRadius: null })?.place).toBe("Мастер не отметил место сдачи");
    expect(deliveryView({ ...ready, marked: false, distanceM: null, withinRadius: null }, "EXECUTOR")?.place).toBe("Вы не отметили место сдачи");
    expect(deliveryView(null)).toBeNull();
  });
});

describe("portfolioStep: «Фото в портфолио» мастера завершённой сделки (флаг dealPortfolio)", () => {
  const p = ru.app.masterDeal.card.portfolio;

  it("покупателю и без ответа модуля — блока нет", () => {
    expect(portfolioStep("d1", null)).toBeNull();
    expect(portfolioStep("d1", { viewer: "CLIENT", consent: true })).toBeNull();
  });

  it("есть фото сдачи, работы нет — «Добавить в портфолио» на экран v2; разрешения ещё нет", () => {
    expect(portfolioStep("d 1", { viewer: "EXECUTOR", consent: false, itemId: null, photos: 2 })).toEqual({
      title: p.section,
      body: p.body,
      consent: p.waitingConsent,
      add: { label: p.add, href: "/executor/portfolio/from-deal/d%201" },
      lead: false,
      open: null,
      note: null,
    });
  });

  it("работа уже есть — «Открыть работу», без действия добавить; разрешение дано", () => {
    expect(portfolioStep("d1", { viewer: "EXECUTOR", consent: true, itemId: "w1", photos: 2 })).toEqual({
      title: p.section,
      body: p.added,
      consent: p.consentOk,
      add: null,
      lead: false,
      open: { label: p.open, href: "/executor/portfolio/w1" },
      note: null,
    });
  });

  it("фото сдачи нет — объяснение, действия нет", () => {
    expect(portfolioStep("d1", { viewer: "EXECUTOR", consent: false, itemId: null, photos: 0 })).toMatchObject({ add: null, open: null, note: p.noPhotos });
  });
});

describe("buyerPortfolioStep: вход покупателя на выбор показа (флаг dealPortfolio)", () => {
  const b = ru.app.deal.showcase.portfolio;

  it("выбора ещё нет — «Выбрать, что показать» на экран выбора показа", () => {
    expect(buyerPortfolioStep("d1", { changeable: true, answered: false })).toEqual({
      title: b.section,
      body: b.body,
      consent: null,
      add: { label: b.action, href: "/deals/d1/showcase" },
      lead: true,
      open: null,
      note: null,
    });
  });

  it("выбор есть, менять нельзя или выбор не прочитан — блока нет", () => {
    expect(buyerPortfolioStep("d1", { changeable: true, answered: true })).toBeNull();
    expect(buyerPortfolioStep("d1", { changeable: false, answered: false })).toBeNull();
    expect(buyerPortfolioStep("d1", null)).toBeNull();
  });
});
