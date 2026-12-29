import { companyMailto } from "@/config/company";
import type { DealStatus, DocumentKind, DocumentStatus } from "@/generated/prisma/enums";
import { formatDate, formatDateTime, formatDayMonth, formatDays, formatMonths } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { formatMoney, type MoneyRow, type MoneyTone } from "@/kit";
import type { DealPortfolioPanel } from "@/modules/companies";
import type { BankConsentState, NextStep } from "@/modules/deal-core";
import { daysSince, readyOverdue, startLate } from "@/modules/deal-core/client";
import type { MoneyBlock } from "@/modules/payments";
import { mapQuery } from "@/platform/city";
import { masterPaid, type DisputeOutcome } from "../../../_parts/deal-summary";
import { to } from "../../../_shell/paths";
import type { DealSide } from "../../../_shell/side";

// Вид карточки сделки (чистые функции, без React и базы): «Сейчас / Дальше» с одним главным действием по таблице состояний
// стороны, блок денег из журнала, «Заказ», «Документы», «История», текст последствий отмены. Сторона (`side`: покупатель или
// мастер) выбирает таблицу и слова; тексты покупателя — `ru.app.deal.card`, мастера — `ru.app.master.deal`. Страница
// читает модули (getDealView, readDealDocuments, dealContacts, bankConsentState) и отдаёт сюда готовые данные.

const t = ru.app.deal.card;
const tm = ru.app.master.deal;
const tmd = ru.app.masterDeal;

const dealPath = (id: string) => `/deals/${encodeURIComponent(id)}`;

/**
 * Адреса экранов сделки: подпись, спор, история денег — обе стороны; оплата и отзыв — покупатель; начало работы, отчёт о
 * ходе работ и сдача — мастер.
 */
export const dealHrefs = (id: string) => ({
  card: to(dealPath(id)),
  sign: (documentId: string) => to(`${dealPath(id)}/sign/${encodeURIComponent(documentId)}`),
  pay: to(`${dealPath(id)}/pay`),
  start: to(`${dealPath(id)}/start`),
  progress: to(`${dealPath(id)}/progress`),
  ready: to(`${dealPath(id)}/ready`),
  /** Спор: открытый — его состояние, решённый — решение оператора. */
  dispute: to(`${dealPath(id)}/dispute`),
  /** Форма спора — и после решённого: без `new` там открылось бы прежнее решение. */
  openDispute: to(`${dealPath(id)}/dispute?new=1`),
  review: to(`${dealPath(id)}/review`),
  showcase: to(`${dealPath(id)}/showcase`),
  address: to(`${dealPath(id)}/address`),
  money: to(`${dealPath(id)}/money`),
  history: to(`${dealPath(id)}?history=all#history`),
});

// ─── «Сейчас / Дальше» ───────────────────────────────────────────────────────────────────────────────────────────────

/** Строка таблицы «что сейчас» (общие строки и строки стороны: мастер — `bank-consent`, `wait-pay`, `start`, `ready`, `sign-act`). */
export type NowKind =
  | "sign-offer"
  | "wait-offer"
  | "bank-consent"
  | "wait-pay"
  | "start"
  | "ready"
  | "sign-act"
  | "pay"
  | "pay-wait-master"
  | "pay-pending"
  | "pay-transfer"
  | "wait-start"
  | "wait-ready"
  | "accept"
  | "wait-act"
  | "wait-payout"
  | "wait-refund"
  | "wait-settlement"
  | "dispute"
  | "dispute-split"
  | "dispute-refund"
  | "review"
  | "done"
  | "cancelled"
  | "refunded"
  | "unknown";

export type NowInput = {
  id: string;
  /** Чьими глазами: покупатель (`CLIENT`) или мастер (`EXECUTOR`) — сторона из `partyDeal`. */
  side: DealSide;
  /** «Что дальше» модуля (`deal.next`): действие и чьё оно. */
  next: NextStep;
  /** Действующие оферта и акт приёмки (их подписывают обе стороны). */
  contractId: string | null;
  actId: string | null;
  /** Покупатель: к оплате — главная сумма блока денег до оплаты. Мастеру не показывается. */
  payTiyn: bigint;
  /** Оплата переводом по реквизитам (провайдер `MANUAL`): перевод делает сам покупатель, оператор подтверждает. */
  manual: boolean;
  /** Отметки сторон «Передача данных банку» (только до оплаты; иначе или при сбое чтения — `null`). */
  bank: BankConsentState | null;
  /** Плановая готовность из модуля, если известна. */
  plannedReadyAt: Date | null;
  /** Своей позиции по открытому спору ещё нет (`needsPosition`). */
  needsPosition: boolean;
  /** Сделка отменена до оплаты (`CANCELLED`): модуль и тогда предлагает отзыв, но сначала человеку — что сделки больше нет. */
  cancelled: boolean;
  /** Деньги уходят из банка целиком покупателю (журнал: `moneyBlock.kind === "refunded"`), а не частями. */
  refundAll: boolean;
  /** Исход решённого спора (последний спор); открыт или не было — `null`. */
  disputeOutcome: DisputeOutcome | null;
  /** До какой даты гарантия мастера (`dates.warrantyUntil`); мебель не принята или срок ноль — `null`. */
  warrantyUntil: Date | null;
  /** Мастер: покупатель оферту уже подписал. */
  buyerSigned?: boolean;
  /** Мастер: оплата уже у него, а банк ещё проводит остальные операции (`masterPaid`). */
  paid?: boolean;
  /** Мастер подписывает акт ещё и от руки (флаг executorHandSignsAct: так требует модуль для этого акта). */
  actByHand?: boolean;
  /** Сегодня по Астане (`YYYY-MM-DD`): от неё — «мастер ещё не начал» и «срок был». */
  today: string;
  paidAt: Date | null;
  chatHref: string;
  /** Спор можно открыть (`deal.can.openDispute`): иначе ссылка вела бы в отказ. */
  canDispute: boolean;
  /** Документ, который ждёт подписи смотрящего, он уже подписал от руки — осталась ЭЦП. */
  ecpLeft: boolean;
};

export type NowView = {
  kind: NowKind;
  title: string;
  body?: string;
  next?: string;
  /** Единственное главное действие экрана; `null` — от смотрящего сейчас ничего не нужно. */
  primary: { label: string; href: string } | null;
  /**
   * Второстепенная ссылка под «Сейчас»: спор и решение по нему, согласие заранее (экран оплаты), замечания и спор, чат (и о гарантии), новая заявка
   * или отчёт о ходе работ (мастер). `external` — файл в новой вкладке.
   */
  link: { label: string; href: string; external?: boolean } | null;
};

const row = (kind: NowKind, text: { title: string; body?: string; next?: string }, primary: NowView["primary"] = null, link: NowView["link"] = null): NowView => ({
  kind,
  title: text.title,
  ...(text.body ? { body: text.body } : {}),
  ...(text.next ? { next: text.next } : {}),
  primary,
  link,
});

/**
 * Строка решённого спора, если исход меняет картину: раздел и полный возврат; ссылка — на решение оператора с объяснением.
 * `CONTINUE` — сделка идёт как обычно.
 */
function resolvedDispute(i: NowInput, review: NowView["primary"]): NowView | null {
  const n = t.now;
  const { action } = i.next;
  const decision = { label: n.dispute.decision, href: dealHrefs(i.id).dispute };
  const leaving = action === "waitRefund" || action === "waitPayout";
  if ((i.disputeOutcome === "PARTIAL_SPLIT" || i.disputeOutcome === "FULL_PAYOUT") && (leaving || action === "done" || action === "leaveReview")) {
    const text = i.disputeOutcome === "FULL_PAYOUT" ? n.disputePayout : n.disputeSplit;
    return row("dispute-split", { title: text.title, body: leaving ? text.pending : text.done }, review, decision);
  }
  if (i.disputeOutcome === "FULL_REFUND" && (action === "waitRefund" || action === "refunded" || action === "leaveReview")) {
    const done = action !== "waitRefund";
    return row("dispute-refund", { title: done ? n.disputeRefund.done : n.disputeRefund.pending, body: done ? n.disputeRefund.bodyDone : n.disputeRefund.body }, review, decision);
  }
  return null;
}

/** Открытый спор: ждут мою позицию — это мой шаг, главной кнопкой; иначе — ссылка посмотреть спор. */
function openDispute(i: NowInput, n: typeof t.now | typeof tm.now): NowView {
  const { dispute: href } = dealHrefs(i.id);
  return i.needsPosition ? row("dispute", n.disputeMine, { label: n.dispute.position, href }) : row("dispute", n.dispute, null, { label: n.dispute.open, href });
}

/**
 * «Сейчас / Дальше» по стороне: таблица покупателя или мастера (`buyerNow`, `masterNow`).
 *
 * Таблица «что сейчас» покупателя по `deal.next` модуля (`deal-core/next-step.ts`). Главное действие ведёт на отдельный
 * экран шага (подпись, оплата, отзыв), а не раскрывает форму здесь. Действия, которых у покупателя не бывает (шаги мастера и
 * оператора), и действие без нужного документа — «Сделка идёт» без кнопки.
 *
 * Оплата и отметки банку (`bankLocked` из features): без своей отметки покупатель всё равно идёт на экран оплаты — отметка
 * ставится там; без отметки мастера оплата закрыта — экран говорит, чего ждём, вместо кнопки. Оплата переводом (ручной
 * провайдер): запрос отправлен — как перевести, подскажет поддержка, а не «платить не нужно».
 */
export function nowView(i: NowInput): NowView {
  return i.side === "CLIENT" ? buyerNow(i) : masterNow(i);
}

function buyerNow(i: NowInput): NowView {
  const n = t.now;
  const h = dealHrefs(i.id);
  const { action, mine } = i.next;
  const write = { label: t.master.write, href: i.chatHref };
  const dispute = i.canDispute ? { label: t.actions.dispute, href: h.openDispute } : null;
  const day = (date: Date) => formatDayMonth(date, new Date(`${i.today}T00:00:00+05:00`));
  const review = action === "leaveReview" && mine ? { label: n.review.action, href: h.review } : null;
  const resolved = resolvedDispute(i, review);
  if (resolved) return resolved;
  const again = { label: n.cancelled.again, href: to("/requests/new") };
  // Гарантия действует (последний день — ещё да): у завершённой сделки — её срок и ссылка в чат.
  const warranty = i.warrantyUntil && daysSince(i.warrantyUntil, i.today) <= 0 ? { next: n.warranty.next(formatDate(i.warrantyUntil)) } : null;
  const aboutWarranty = warranty && { label: n.warranty.write, href: i.chatHref };
  const done = row("done", { ...n.done, ...warranty }, null, aboutWarranty);
  switch (action) {
    case "signContract":
      return mine && i.contractId ? row("sign-offer", i.ecpLeft ? { ...n.signOffer, body: n.signOffer.bodyEcpLeft } : n.signOffer, { label: n.signOffer.action, href: h.sign(i.contractId) }) : row("unknown", n.unknown);
    case "waitContractSignature":
      return row("wait-offer", n.waitOffer);
    case "pay":
      if (!mine) return row("unknown", n.unknown);
      if (i.bank !== null && !i.bank.other) {
        const w = n.payWaitMaster;
        // Своё согласие можно дать заранее — второстепенной ссылкой на экран оплаты; дано — ссылки нет, ждём мастера.
        return i.bank.mine
          ? row("pay-wait-master", { ...w, title: w.titleMineGiven })
          : row("pay-wait-master", w, null, { label: w.ahead, href: h.pay });
      }
      return row("pay", n.pay, { label: n.pay.action(formatMoney(i.payTiyn)), href: h.pay });
    case "waitPaymentConfirmation":
      if (!i.manual) return row("pay-pending", n.payPending);
      return row(
        "pay-transfer",
        { title: n.payTransfer.title(formatMoney(i.payTiyn)), body: n.payTransfer.body, next: n.payTransfer.next },
        null,
        // Реквизитов в оферте нет: ссылка — на почту поддержки (оферта — в разделе «Документы» карточки).
        { label: n.payTransfer.support, href: companyMailto },
      );
    case "waitStart":
      if (i.paidAt && startLate(i.paidAt, i.today)) {
        return row("wait-start", { title: n.waitStart.lateTitle, body: n.waitStart.late(day(i.paidAt)), next: n.waitStart.next }, null, write);
      }
      return row("wait-start", n.waitStart);
    case "waitReady":
      if (i.plannedReadyAt && readyOverdue(i.plannedReadyAt, i.today)) {
        const w = n.waitReady;
        const was = day(i.plannedReadyAt);
        return row("wait-ready", { ...w, body: dispute ? w.overdue(was) : w.overdueWrite(was) }, null, dispute ?? write);
      }
      return row("wait-ready", { ...n.waitReady, body: i.plannedReadyAt ? n.waitReady.readyBy(formatDate(i.plannedReadyAt)) : n.waitReady.body });
    case "signAct":
      if (!mine || !i.actId) return row("unknown", n.unknown);
      return row(
        "accept",
        i.ecpLeft ? { ...n.accept, body: n.accept.bodyEcpLeft } : n.accept,
        { label: n.accept.action, href: h.sign(i.actId) },
        i.canDispute ? { label: n.accept.remarks, href: h.openDispute } : null,
      );
    case "waitMasterActSignature":
      return dispute ? row("wait-act", { ...n.waitAct, body: n.waitAct.silent }, null, dispute) : row("wait-act", n.waitAct);
    case "waitPayout":
      return row("wait-payout", n.waitPayout);
    case "waitRefund":
      return i.refundAll ? row("wait-refund", n.waitRefund) : row("wait-settlement", n.waitSettlement);
    case "waitDispute":
      return openDispute(i, n);
    case "leaveReview":
      if (review && i.cancelled) return row("cancelled", n.cancelled, review, again);
      // Деньги вернулись: мебели нет, заявка закрыта — заказать снова можно отсюда же, как после отмены до оплаты.
      return review ? row("review", { ...n.review, ...warranty }, review, i.refundAll ? again : aboutWarranty) : done;
    case "done":
      return done;
    case "cancelled":
      return row("cancelled", n.cancelled, null, again);
    case "refunded":
      return row("refunded", n.refunded, null, again);
    // Шаги мастера и оператора: покупателю их не показывает модуль; на всякий случай — без кнопки.
    case "waitPayment":
    case "startWork":
    case "submitReady":
    case "signActEcp":
    case "waitAct":
    case "resolveDispute":
    case "none":
      return row("unknown", n.unknown);
  }
}

/** Строка решённого спора мастера, если исход меняет картину: раздел и полный возврат покупателю. */
function masterResolvedDispute(i: NowInput): NowView | null {
  const n = tm.now;
  const { action } = i.next;
  const decision = { label: n.dispute.decision, href: dealHrefs(i.id).dispute };
  const leaving = action === "waitRefund" || action === "waitPayout";
  if (i.disputeOutcome === "FULL_PAYOUT" && (leaving || action === "done")) {
    return row("dispute-split", { title: n.disputePayout.title, body: leaving && !i.paid ? n.disputePayout.pending : n.disputePayout.done }, null, decision);
  }
  if (i.disputeOutcome === "PARTIAL_SPLIT" && (leaving || action === "done")) {
    const pending = i.paid ? n.disputeSplit.paid : n.disputeSplit.pending;
    return row("dispute-split", { title: n.disputeSplit.title, body: leaving ? pending : n.disputeSplit.done }, null, decision);
  }
  if (i.disputeOutcome === "FULL_REFUND" && (action === "waitRefund" || action === "refunded")) {
    const done = action === "refunded";
    return row("dispute-refund", { title: done ? n.disputeRefund.done : n.disputeRefund.pending, body: done ? n.disputeRefund.bodyDone : n.disputeRefund.body }, null, decision);
  }
  return null;
}

/**
 * Таблица «что сейчас» мастера по `deal.next` модуля (`deal-core/next-step.ts`). Главное действие ведёт на экран шага:
 * подпись оферты (там же согласие на передачу данных банку — без него подпись закрыта), начало работы, сдача работы,
 * подпись акта ЭЦП. Сумм покупателя (к оплате) здесь нет. Шаги покупателя и оператора и действие без нужного
 * документа — «Сделка идёт» без кнопки.
 *
 * Оферта заключена, а своего согласия для банка нет (`bank.mine === false` при ожидании оплаты) — оплату покупателя
 * закрывает мастер: строка «Дайте согласие для банка» ведёт на экран оферты, где ставится согласие.
 */
function masterNow(i: NowInput): NowView {
  const n = tm.now;
  const h = dealHrefs(i.id);
  const { action, mine } = i.next;
  const resolved = masterResolvedDispute(i);
  if (resolved) return resolved;
  switch (action) {
    case "signContract": {
      if (!mine || !i.contractId) return row("unknown", n.unknown);
      const unsigned = i.bank?.mine ? n.signOffer.bodyConsentGiven : n.signOffer.body;
      const body = i.ecpLeft ? n.signOffer.bodyEcpLeft : unsigned;
      const next = i.buyerSigned ? n.signOffer.nextBuyerSigned : n.signOffer.next;
      return row("sign-offer", { title: n.signOffer.title, body, next }, { label: n.signOffer.action, href: h.sign(i.contractId) });
    }
    case "waitContractSignature":
      return row("wait-offer", n.waitOffer);
    case "waitPayment":
      if (i.bank !== null && !i.bank.mine) {
        return i.contractId ? row("bank-consent", n.bankConsent, { label: n.bankConsent.action, href: h.sign(i.contractId) }) : row("bank-consent", n.bankConsent);
      }
      return row("wait-pay", n.waitPay);
    case "waitPaymentConfirmation":
      // Ручной провайдер: покупатель пока только спросил, как перевести, — в банке подтверждать нечего.
      return i.manual ? row("wait-pay", n.waitPay) : row("pay-pending", n.payPending);
    case "startWork":
      return mine ? row("start", n.start, { label: n.start.action, href: h.start }) : row("unknown", n.unknown);
    case "submitReady": {
      if (!mine) return row("unknown", n.unknown);
      const body = i.plannedReadyAt ? n.ready.readyBy(formatDate(i.plannedReadyAt)) : n.ready.body;
      return row("ready", { ...n.ready, body }, { label: n.ready.action, href: h.ready }, { label: n.ready.progress, href: h.progress });
    }
    case "signActEcp":
      if (!mine || !i.actId) return row("unknown", n.unknown);
      return row("sign-act", i.actByHand ? { ...n.signAct, body: n.signAct.bodyHand } : n.signAct, { label: n.signAct.action, href: h.sign(i.actId) });
    case "waitAct":
      return i.canDispute
        ? row("wait-act", { ...n.waitAct, body: n.waitAct.silent }, null, { label: t.actions.dispute, href: h.openDispute })
        : row("wait-act", n.waitAct);
    case "waitPayout":
      return row("wait-payout", i.paid ? n.paid : n.waitPayout);
    case "waitRefund":
      return i.refundAll ? row("wait-refund", n.waitRefund) : row("wait-settlement", n.waitSettlement);
    case "waitDispute":
      return openDispute(i, n);
    case "done":
      return row("done", n.done);
    case "cancelled":
      return row("cancelled", n.cancelled);
    case "refunded":
      return row("refunded", n.refunded);
    // Шаги покупателя и оператора: мастеру их не показывает модуль; на всякий случай — без кнопки.
    case "pay":
    case "waitStart":
    case "waitReady":
    case "signAct":
    case "waitMasterActSignature":
    case "leaveReview":
    case "resolveDispute":
    case "none":
      return row("unknown", n.unknown);
  }
}

// ─── Деньги ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Снимок оферты (`deal.money`) и смета покупателя (`deal.estimate`) — суммы из модуля, здесь ничего не считается. */
export type MoneyInput = {
  block: MoneyBlock;
  estimate: { priceTiyn: bigint; extraTiyn: bigint; totalTiyn: bigint };
  snapshot: { priceTiyn: bigint; buyerTotalTiyn: bigint };
  /** Оплата переводом по реквизитам (провайдер `MANUAL`); по умолчанию — нет. */
  manual?: boolean;
  /** Исход решённого спора: при `FULL_PAYOUT` оплата ушла мастеру без приёмки — пояснение говорит о решении оператора. */
  outcome?: DisputeOutcome | null;
};

/**
 * Где показан блок денег: `card` — карточка сделки (одна сумма крупно, без строк-повторов главной суммы и без даты
 * резерва), `history` — история денег (полная смета строками и дата резерва из журнала). По умолчанию — история.
 */
export type MoneyPlace = "card" | "history";

export type MoneyView = {
  tone: MoneyTone;
  title: string;
  amount: bigint;
  /** Строки; `explain: true` — к этой строке пояснение `explain` («Что это?»). */
  rows: (Omit<MoneyRow, "explain"> & { explain?: true })[];
  note?: string;
  /**
   * Пояснение «Что это?» по факту состояния (до приёмки — деньги в банке, после — оплата мастеру): у строки с `explain: true`,
   * а если такой строки нет — в конце примечания. Нет — пояснения нет.
   */
  explain?: { title: string; body: string };
  /** Доказательство из журнала вторичным текстом под блоком (история денег): дата резерва. */
  proof?: string;
  /** Есть ли операции в журнале (оплата хотя бы начата): нет — ссылки «История денег» на карточке нет, экран был бы пуст. */
  operations: boolean;
};

/** Операции в журнале есть, как только оплата начата (в обработке, прошла или не прошла); до неё история денег пуста. */
const hasOperations = (block: MoneyBlock): boolean => block.kind !== "awaiting" || block.payment !== "none";

/**
 * Блок денег покупателя — только из журнала (`moneyBlock`): тон по виду блока (`protected` — единственный зелёный),
 * главная сумма — то, что сейчас важно покупателю: к оплате (без доплат), в банке, сколько он заплатил (после выплаты),
 * сколько возвращено. Выплату мастеру (цена − гарантия 6%) покупателю не показываем. Покупатель платит ровно цену по
 * оферте (ADR-015), поэтому на карточке (`place: "card"`) строк сметы нет — они повторяли бы главную сумму; «Что это?» —
 * в конце примечания, а в споре и после выплаты его нет. В истории денег — смета строками («Цена по оферте», «Итого к
 * оплате») с пояснением по факту: до приёмки — деньги в банке, после — оплата мастеру. Пометка тестового платежа (`isTest`)
 * в v2 не выводится.
 */
export function moneyView({ block, estimate, snapshot, manual = false, outcome = null }: MoneyInput, place: MoneyPlace = "history"): MoneyView {
  const m = t.money;
  const card = place === "card";
  const operations = hasOperations(block);
  const held = { title: m.explain.title, body: m.explain.body };
  const offerRows = card ? [] : [{ label: m.price, amount: snapshot.priceTiyn, explain: true as const }];
  switch (block.kind) {
    case "awaiting": {
      const text = block.payment === "PENDING" ? (manual ? m.transfer : m.pending) : block.payment === "FAILED" ? (manual ? m.requestWithdrawn : m.failed) : m.awaiting;
      const rows = card
        ? []
        : [
            { label: m.price, amount: estimate.priceTiyn },
            { label: m.total, amount: estimate.totalTiyn, total: true, explain: true as const },
          ];
      return { tone: "awaiting", title: text.title, amount: estimate.totalTiyn, rows, note: text.note, explain: held, operations };
    }
    case "protected":
      return {
        tone: "protected",
        title: m.protected.title,
        amount: block.amountTiyn,
        rows: offerRows,
        note: m.protected.note,
        explain: held,
        ...(card ? {} : { proof: m.reservedAt(formatDate(block.reservedAt)) }),
        operations,
      };
    case "frozen":
      // Карточка: заголовок и сумма — всё (что дальше — в «Сейчас»).
      return card
        ? { tone: "frozen", title: m.frozen.title, amount: block.bankBalanceTiyn, rows: [], operations }
        : { tone: "frozen", title: m.frozen.title, amount: block.bankBalanceTiyn, rows: offerRows, note: m.frozen.note, explain: held, operations };
    case "completed": {
      const split = block.refundedTiyn > 0n;
      const rows = [...offerRows, ...(split ? [{ label: block.settled ? m.refundedRow : m.refundingRow, amount: block.refundedTiyn }] : [])];
      const c = m.completed;
      const note = split ? (block.settled ? c.splitDone : c.splitPending) : block.settled ? c.done : c.pending;
      const x = m.explain;
      const after = outcome === "FULL_PAYOUT" ? (block.settled ? x.paidByDispute : x.payingByDispute) : block.settled ? x.paid : x.paying;
      // Сколько заплатил покупатель — из журнала (`paidTiyn`, подтверждённая оплата); снимок оферты — только если оплаты в журнале нет.
      return { tone: "completed", title: c.title, amount: block.paidTiyn ?? snapshot.buyerTotalTiyn, rows, note, ...(card ? {} : { explain: after }), operations };
    }
    case "refunded":
      return { tone: "refunded", title: block.settled ? m.refunded.done : m.refunded.pending, amount: block.amountTiyn, rows: [], operations };
  }
}

/** Деньги мастера: журнал (`moneyBlock`) и смета мастера (`partyEstimate("EXECUTOR")` модуля: цена, гарантия 6%, «вы получите»). */
export type MasterMoneyInput = {
  block: MoneyBlock;
  estimate: { priceTiyn: bigint; extraTiyn: bigint; totalTiyn: bigint };
  /** Оплата переводом (провайдер `MANUAL`); по умолчанию — нет. */
  manual?: boolean;
  /** Исход решённого спора — как у покупателя (`MoneyInput`). */
  outcome?: DisputeOutcome | null;
};

/**
 * Блок денег мастера — только из журнала (`moneyBlock`) и сметы мастера, ничего не считается здесь. Главная сумма — всегда
 * сумма мастера, и заголовок называет её: пока оплаты мастеру нет (ждём оплату, оплата идёт или не прошла, деньги
 * покупателя в банке) — «Вы получите после приёмки» (цена по оферте − гарантия 6%), а состояние — пояснением;
 * спор — «Оплата вам приостановлена спором»; после раскрытия — его часть из журнала (`paidToMasterTiyn`: идёт или получена).
 * Строки — «Цена по оферте» и «Гарантия оплаты и клиента (6%)» с пояснением по факту (до приёмки — деньги в банке, после —
 * оплата); итог «Вы получите» — только в истории денег (на карточке он повторял бы главную сумму) и не во время спора: сколько
 * получит мастер, решит оператор. Сумм покупателя (к оплате,
 * остаток в банке) мастеру не показываем; полный возврат — «Вы получите по этой сделке: 0 ₸», без суммы. Раздел по спору —
 * исключение: возвращённое покупателю и гарантия — строками из журнала, иначе часть мастера не сходится с ценой.
 */
export function masterMoneyView({ block, estimate, manual = false, outcome = null }: MasterMoneyInput, place: MoneyPlace = "history"): MoneyView {
  const m = tmd.card.money;
  const card = place === "card";
  const operations = hasOperations(block);
  const priceRow = { label: m.price, amount: estimate.priceTiyn };
  const withoutTotal = [priceRow, { label: m.guarantee, amount: estimate.extraTiyn, explain: true as const }];
  const offerRows = (youGet: bigint, label: string = m.youGet) => [...withoutTotal, ...(card ? [] : [{ label, amount: youGet, total: true }])];
  const explain = (body: string) => ({ title: m.explain.title, body });
  switch (block.kind) {
    case "awaiting": {
      // Ручной провайдер: до подтверждения оператора денег у банка нет — для мастера это «ждём оплату».
      const pending = manual ? m.awaiting : m.pending;
      const note = block.payment === "PENDING" ? pending : block.payment === "FAILED" ? (manual ? m.requestWithdrawn : m.failed) : m.awaiting;
      return { tone: "awaiting", title: m.youGetAfter, amount: estimate.totalTiyn, rows: offerRows(estimate.totalTiyn), note, explain: explain(m.explain.body), operations };
    }
    case "protected":
      return {
        tone: "protected",
        title: m.youGetAfter,
        amount: estimate.totalTiyn,
        rows: offerRows(estimate.totalTiyn),
        note: m.protected,
        explain: explain(m.explain.body),
        ...(card ? {} : { proof: m.reservedAt(formatDate(block.reservedAt)) }),
        operations,
      };
    case "frozen":
      return { tone: "frozen", title: m.frozen.title, amount: estimate.totalTiyn, rows: withoutTotal, note: m.frozen.note, explain: explain(m.explain.body), operations };
    case "completed": {
      const c = m.completed;
      // Своя оплата уже у мастера — «Вы получили», даже если банк ещё проводит остальные операции.
      const paid = masterPaid(block);
      // Раздел по спору: гарантия — от доли мастера, а не от сметы, поэтому обе суммы из журнала.
      if (block.refundedTiyn > 0n) {
        // Со сбором покупателя (сделки до ADR-015) части не складываются в цену — остаток только словами.
        const parts =
          block.protectionTiyn > 0n
            ? []
            : [{ label: block.settled ? m.refundedRow : m.refundingRow, amount: block.refundedTiyn }, ...(block.platformTiyn === undefined ? [] : [{ label: m.guarantee, amount: block.platformTiyn }])];
        return {
          tone: "completed",
          title: paid ? c.splitDone : c.splitPending,
          amount: block.paidToMasterTiyn,
          rows: [priceRow, ...parts],
          note: block.settled ? c.splitNote : c.splitNotePending,
          operations,
        };
      }
      const x = m.explain;
      const why = outcome === "FULL_PAYOUT" ? (paid ? x.paidByDispute : x.payingByDispute) : paid ? x.paid : x.paying;
      // Оплата получена — итог в прошедшем времени («Вы получили»); пока банк переводит — «Вы получите».
      return {
        tone: "completed",
        title: paid ? c.done : c.pending,
        amount: block.paidToMasterTiyn,
        rows: offerRows(block.paidToMasterTiyn, paid ? m.youGot : m.youGet),
        explain: explain(why),
        operations,
      };
    }
    case "refunded": {
      // Карточка: «деньги вернулись покупателю» уже сказано в «Сейчас» — примечание только пока банк возвращает.
      const note = block.settled ? (card ? null : m.refunded.done) : m.refunded.pending;
      return { tone: "refunded", title: m.refunded.title, amount: 0n, rows: [priceRow], ...(note ? { note } : {}), operations };
    }
  }
}

// ─── Отмена ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Текст последствий отмены — ровно то, что делает `cancelDeal` модуля: до оплаты (CREATED) сделка отменяется, денег нет;
 * после оплаты (PAID_HOLD, деньги в банке) — возврат всей зарезервированной суммы (`heldEntry`, она же сумма блока
 * «под защитой»), то есть цена по оферте: онлайн-оплата — на карту, перевод по реквизитам — «вам».
 * Мастер отменяет только до оплаты (`can.cancel` модуля): после оплаты отменяет покупатель, текста мастеру нет.
 * Отмена недоступна (`can.cancel`) или состояние другое — `null`.
 */
export function cancelText(i: { side: DealSide; canCancel: boolean; status: DealStatus; block: MoneyBlock; manual: boolean }): string | null {
  if (!i.canCancel) return null;
  if (i.side === "EXECUTOR") return i.status === "CREATED" ? tm.actions.cancelBeforePay : null;
  if (i.status === "CREATED") return t.actions.cancelBeforePay;
  if (i.status === "PAID_HOLD" && i.block.kind === "protected") {
    const amount = formatMoney(i.block.amountTiyn);
    return i.manual ? t.actions.cancelAfterTransfer(amount) : t.actions.cancelAfterPay(amount);
  }
  return null;
}

// ─── Заказ, документы, история ───────────────────────────────────────────────────────────────────────────────────────

export type OrderMap = { point: { lat: number; lng: number } | null; address: string };

/** Ссылка под значением строки «Заказа» (покупателю — «Указать адрес» / «Изменить»). */
export type OrderLink = { label: string; href: string };

export type OrderRow = {
  label: string;
  value: string;
  /** Под значением — ссылки «Открыть на карте» (адрес заказа): по точке, а без неё — поиск по адресу. */
  map?: OrderMap;
  link?: OrderLink;
};

/** Оконченная сделка (завершена, отменена, деньги возвращены): адрес больше не меняется, плашка статуса на карточке. */
const ENDED: ReadonlySet<DealStatus> = new Set(["SPLIT_PAYOUT", "CANCELLED", "REFUNDED"]);
export const dealEnded = (status: DealStatus): boolean => ENDED.has(status);

/**
 * Адрес заказа на карточке (ADR-016). Покупатель — свой адрес сделки (`getDealAddress`) и ссылка на экран адреса, пока сделка
 * не окончена (`addressHref`; окончена — `null`). Мастер — адрес от модуля заявок, только после заключения оферты (`signed`).
 */
export type OrderAddress =
  | { side: "CLIENT"; address: string | null; location: { lat: number; lng: number } | null; addressHref: string | null }
  | { side: "EXECUTOR"; signed: boolean; address: string | null; location: { lat: number; lng: number } | null };

export type OrderInput = {
  city: string | null;
  place: OrderAddress;
  plannedReadyAt: Date | null;
  durationDays: number;
  warrantyMonths: number;
  /** До какой даты гарантия (`dates.warrantyUntil`); мебель не принята — `null`, показываем срок в месяцах. */
  warrantyUntil: Date | null;
  /** Дата готовности уже стоит в «Сейчас» — здесь не повторяется. */
  readyShownInNow: boolean;
};

/** Строки места: город — пока адреса нет (адрес покупатель пишет полностью), и строка «Адрес» по стороне. */
function placeRows(city: string | null, place: OrderAddress): OrderRow[] {
  const cityRow = (address: string | null): OrderRow[] => (city && !address ? [{ label: t.order.city, value: city }] : []);
  const shown = (label: string, address: string, location: OrderAddress["location"]): OrderRow => ({ label, value: address, map: { point: location ?? null, address: mapQuery(city, address) } });
  if (place.side === "EXECUTOR") {
    // До оферты мастеру — только город; после — адрес или подсказка уточнить его в чате.
    if (!place.signed) return cityRow(null);
    const row: OrderRow = place.address ? shown(tmd.card.order.address, place.address, place.location) : { label: tmd.card.order.address, value: tmd.card.order.addressMissing };
    return [...cityRow(place.address), row];
  }
  const link = (label: string): { link?: OrderLink } => (place.addressHref ? { link: { label, href: place.addressHref } } : {});
  const row: OrderRow = place.address
    ? { ...shown(t.order.address, place.address, place.location), ...link(t.order.addressChange) }
    : { label: t.order.address, value: t.order.addressNone, ...link(t.order.addressAdd) };
  return [...cityRow(place.address), row];
}

/**
 * «Заказ»: существенные условия — все строки видны сразу. Название — в заголовке экрана, дата оферты — в «Истории»: здесь их
 * нет. Место — город и адрес по стороне (`placeRows`). Срок — одной строкой: известна плановая дата готовности — дата (если её
 * уже не назвала карточка «Сейчас»), иначе — срок в днях с начала работы, как в оферте. Другая сторона — в своём блоке.
 */
export function orderRows(o: OrderInput): OrderRow[] {
  const r = t.order;
  const term = o.plannedReadyAt
    ? o.readyShownInNow
      ? []
      : [{ label: r.readyBy, value: formatDate(o.plannedReadyAt) }]
    : [{ label: r.duration, value: r.fromStart(formatDays(o.durationDays)) }];
  const warranty = o.warrantyUntil ? r.warrantyUntil(formatDate(o.warrantyUntil)) : formatMonths(o.warrantyMonths);
  return [...placeRows(o.city, o.place), ...term, { label: r.warranty, value: warranty }];
}

export type DocumentInput = {
  id: string;
  kind: DocumentKind;
  number: string;
  status: DocumentStatus;
  pdfUrl: string;
  /** Документ подписывается в приложении (оферта, акт); выписка и расписка — нет. */
  signable: boolean;
  /** Чего не хватает от покупателя (модуль documents). */
  canSign: { hand: boolean; ecp: boolean };
};

export type DocumentRow = {
  id: string;
  name: string;
  /** Статус подписи; `null` — документ не подписывается (выписка, расписка): строки статуса нет. */
  status: string | null;
  href: string;
  /** Имя ссылки для диктора: «Открыть» и вид документа («Открыть оферту», «Открыть акт», «Открыть выписку»); на экране — значок ↗. */
  open: string;
};

/**
 * Статус подписи словами по роду документа (оферта — она, акт — он); выписка и расписка не подписываются — статуса нет. Акт, который
 * так и остался неподписанным, когда сделку закрыло решение по спору (раздел или полный возврат), — «Не подписан: спор
 * решён оператором», а не «Ждёт подписей».
 */
function documentStatus(doc: DocumentInput, outcome: DisputeOutcome | null): string | null {
  const d = t.documents;
  if (!doc.signable || (doc.kind !== "CONTRACT" && doc.kind !== "ACCEPTANCE_ACT")) return null;
  if (doc.kind === "ACCEPTANCE_ACT" && doc.status === "SIGNING" && outcome !== null && outcome !== "CONTINUE") return d.actByDispute;
  if (doc.status === "SIGNING" && (doc.canSign.hand || doc.canSign.ecp)) return d.yours;
  return d.status[doc.kind][doc.status];
}

/**
 * Документы сделки: название с номером, статус подписи («Ждёт вашей подписи», если не хватает вашей), PDF и подпись ссылки
 * по виду документа. `outcome` — исход решённого спора сделки (если был).
 */
export function documentRows(docs: readonly DocumentInput[], outcome: DisputeOutcome | null = null): DocumentRow[] {
  const d = t.documents;
  return docs.map((doc) => ({
    id: doc.id,
    name: d.name(d.kinds[doc.kind], doc.number),
    status: documentStatus(doc, outcome),
    href: doc.pdfUrl,
    open: ru.app.deal.openDocument[doc.kind],
  }));
}

/** Оставленный отзыв (`deal.review`): строки «Оценка», «Отзыв» (если есть текст), «Оставлен». */
export function reviewRows(review: { rating: number; text: string | null; createdAt: Date } | null): { label: string; value: string; stacked: boolean }[] | null {
  if (!review) return null;
  const r = t.review;
  return [
    { label: r.rating, value: r.ratingValue(review.rating), stacked: false },
    ...(review.text ? [{ label: r.text, value: review.text, stacked: true }] : []),
    { label: r.date, value: formatDate(review.createdAt), stacked: false },
  ];
}

export type ReportInput = { id: string; title: string | null; text: string; createdAt: Date; photos: { id: string; src: string }[] };

export type ReportView = { id: string; title: string; time: string; text: string; photos: { id: string; src: string; alt: string }[] };

/**
 * «Ход работ» мастера: отчёты из модуля (`deal.progressReports`, по порядку создания) — свежие сверху; без названия —
 * «Отчёт о ходе работ»; у фото — подпись с названием отчёта и номером.
 */
export function reportsView(reports: readonly ReportInput[]): ReportView[] {
  const r = t.reports;
  return [...reports].reverse().map((report) => {
    const title = report.title?.trim() || r.untitled;
    return {
      id: report.id,
      title,
      time: formatDateTime(report.createdAt),
      text: report.text,
      photos: report.photos.map((photo, index) => ({ id: photo.id, src: photo.src, alt: r.photoAlt(title, index + 1) })),
    };
  });
}

/** Сдача работы из модуля (`deal.ready`): время, фото результата и мягкая проверка GPS. */
export type ReadyInput = {
  at: Date;
  photos: { id: string; src: string }[];
  /** Мастер отметил место сдачи. Точки на карте у адреса может не быть — тогда расстояния нет и при отмеченном месте. */
  marked: boolean;
  distanceM: number | null;
  withinRadius: boolean | null;
  radiusM: number;
} | null;

export type DeliveryView = { time: string; photos: { id: string; src: string; alt: string }[]; place: string; far: boolean };

/**
 * «Сдача работы»: фото результата и место сдачи — обеим сторонам, чтобы покупатель видел, что сдано, до подписи акта.
 * В радиусе — просто «у адреса заказа» (метры — в акте); дальше — предупреждение с метрами (`far`); место отмечено, но
 * сравнить не с чем, или не отмечено — так и сказано. Не сдано — `null`.
 */
export function deliveryView(ready: ReadyInput, side: DealSide = "CLIENT"): DeliveryView | null {
  if (!ready) return null;
  const d = t.delivery;
  const place =
    ready.distanceM === null || ready.withinRadius === null
      ? ready.marked
        ? d.marked
        : d.noGps[side]
      : ready.withinRadius
        ? d.near
        : d.far(String(ready.distanceM), String(ready.radiusM));
  return {
    time: formatDateTime(ready.at),
    photos: ready.photos.map((photo, index) => ({ id: photo.id, src: photo.src, alt: d.photoAlt(index + 1) })),
    place,
    far: ready.withinRadius === false,
  };
}

/** Сколько последних событий видно, пока история свёрнута: телефон и компьютер. */
export const HISTORY_SHOWN = { mobile: 3, desktop: 5 } as const;

export type HistoryEvent = { id: string; action: string; actorRole: string; createdAt: Date };

type Phase = "contract" | "act";

/** Тексты истории стороны в одном виде: «вы» — смотрящий, «другая сторона» — покупатель для мастера и мастер для покупателя. */
type HistoryTexts = {
  created: string;
  signed: { you: Readonly<Record<Phase, string>>; other: Readonly<Record<Phase, string>> };
  concluded: string;
  paid: string;
  started: string;
  ready: string;
  accepted: string;
  completed: string;
  disputeOpened: { you: string; other: string; unknown: string };
  position: { you: string; other: string };
  disputeResolved: string;
  cancelled: { you: string; other: string; unknown: string };
  cancelRequested: string;
  refunded: string;
  review: string;
};

function historyTexts(side: DealSide): HistoryTexts {
  if (side === "EXECUTOR") return tm.history;
  const h = t.history;
  return {
    ...h,
    signed: { you: h.signed.you, other: h.signed.master },
    disputeOpened: { you: h.disputeOpened.you, other: h.disputeOpened.master, unknown: h.disputeOpened.other },
    position: { you: h.position.you, other: h.position.master },
    cancelled: { you: h.cancelled.you, other: h.cancelled.master, unknown: h.cancelled.other },
  };
}

/** Текст по стороне события: смотрящий — «Вы …», другая сторона — «Мастер …» / «Покупатель …»; оператор и система — `null`. */
function whose<T>(actor: string, side: DealSide, texts: { readonly you: T; readonly other: T }): T | null {
  if (actor === side) return texts.you;
  return actor === "CLIENT" || actor === "EXECUTOR" ? texts.other : null;
}

/**
 * Белый список событий для стороны: человеческий текст по действию и стороне («Вы …» / «Мастер …» у покупателя, «Вы …» /
 * «Покупатель …» у мастера). Подписи документа (от руки и ЭЦП) — одна строка на сторону и документ; документ определяется
 * по ходу сделки (до «Мастер сдал работу» — оферта, после — акт). Служебные события (выпуск документов, операции банка,
 * переписка) и неизвестные — `null`. Отчёты о ходе работ — тоже `null`: они с теми же датами показаны в «Ходе работ».
 */
function eventTitle(e: HistoryEvent, phase: Phase, side: DealSide, h: HistoryTexts): string | null {
  switch (e.action) {
    case "deal.created":
      return h.created;
    case "document.signature.added":
    case "document.hand_signature.added":
      return whose(e.actorRole, side, h.signed)?.[phase] ?? null;
    case "deal.signed":
      return h.concluded;
    case "deal.paid":
      return h.paid;
    case "deal.started":
      return h.started;
    case "deal.ready":
      return h.ready;
    case "deal.accepted":
      return h.accepted;
    case "deal.completed":
      return h.completed;
    case "dispute.opened":
      return whose(e.actorRole, side, h.disputeOpened) ?? h.disputeOpened.unknown;
    case "dispute.position.submitted":
      return whose(e.actorRole, side, h.position);
    case "dispute.resolved":
      return h.disputeResolved;
    case "deal.cancelled":
      return whose(e.actorRole, side, h.cancelled) ?? h.cancelled.unknown;
    case "deal.cancel.requested":
      return h.cancelRequested;
    case "deal.refunded":
      return h.refunded;
    case "review.created":
      return h.review;
    default:
      return null;
  }
}

export type HistoryItem = { title: string; time: string; link?: { label: string; href: string } };

/**
 * События сделки для `Timeline` глазами стороны (`side`): события модуля идут по порядку журнала (`seq`); здесь — белый
 * список, по одной строке подписи на сторону и документ, свежие сверху; свёрнутая — последние `limit`.
 *
 * `decision` — ссылка на решение оператора у последнего «Спор решён» (экран спора показывает последний спор). Её даёт
 * карточка, когда в «Сейчас» решения нет: после «сделка продолжается» прочитать объяснение оператора больше негде.
 */
export function historyView(
  history: readonly HistoryEvent[],
  opts: { all: boolean; limit: number; decision?: HistoryItem["link"] | null },
  side: DealSide,
): { items: HistoryItem[]; more: boolean } {
  const texts = historyTexts(side);
  let phase: Phase = "contract";
  const signedOnce = new Set<string>();
  const decided = opts.decision ? history.findLast((e) => e.action === "dispute.resolved") : undefined;
  const shown: HistoryItem[] = [];
  for (const e of history) {
    const title = eventTitle(e, phase, side, texts);
    if (e.action === "deal.ready") phase = "act";
    if (title === null) continue;
    if (e.action === "document.signature.added" || e.action === "document.hand_signature.added") {
      const key = `${phase}:${e.actorRole}`;
      if (signedOnce.has(key)) continue;
      signedOnce.add(key);
    }
    shown.push({ title, time: formatDateTime(e.createdAt), ...(opts.decision && e === decided ? { link: opts.decision } : {}) });
  }
  const fresh = shown.reverse();
  return { items: opts.all ? fresh : fresh.slice(0, opts.limit), more: !opts.all && fresh.length > opts.limit };
}

/**
 * Строка «Показ в профиле мастера: …» с выбором покупателя и ссылкой «Изменить». Только когда покупатель уже выбирал
 * (страница проверяет `answered`): до ответа «Изменить» нечего, тот же выбор ждёт на экране отзыва.
 */
export function showcaseLine(dealId: string, view: { photos: boolean; price: boolean; address: string; signature: string }): { text: string; href: string } {
  const s = ru.app.deal.showcase;
  return { text: s.line(s.summary.of(view)), href: dealHrefs(dealId).showcase };
}

// ─── «Фото в портфолио» (флаг dealPortfolio) ─────────────────────────────────────────────────────────────────────────

/** Блок «Фото в портфолио» завершённой сделки (блок v1 `DealPortfolioPanel`): мастеру — работа, покупателю — разрешение. */
export type PortfolioStepView = {
  title: string;
  /** Пояснение — пока работы из сделки нет (мастеру) или выбора нет (покупателю). */
  body: string | null;
  /** Мастеру: разрешил ли покупатель показ фото; покупателю — `null`. */
  consent: string | null;
  /**
   * Действие блока: мастеру «Добавить в портфолио» (есть фото сдачи, работы ещё нет), покупателю «Выбрать, что показать»;
   * иначе `null`.
   */
  add: { label: string; href: string } | null;
  /**
   * Может ли действие блока стать главным действием экрана (когда у «Сейчас» своего нет): покупателю — да (мастер ждёт его
   * разрешения), мастеру — нет: как в v1, вход в портфолио на карточке мастера всегда второстепенный, у завершённой сделки
   * мастера главного действия нет.
   */
  lead: boolean;
  /** «Открыть работу» — работа из сделки уже в портфолио; иначе `null`. */
  open: { label: string; href: string } | null;
  /** Фото сдачи нет — добавить работу из сделки нельзя; иначе `null`. */
  note: string | null;
};

/**
 * «Фото в портфолио» мастера по ответу модуля (`getDealPortfolioPanel`: только исполнителю завершённой сделки, остальным
 * `null`). Покупателю блока нет: свой выбор показа фото он делает на экране «Показ в профиле мастера» (DealShowcase.photos —
 * то же поле, что согласие v1).
 */
export function portfolioStep(dealId: string, panel: DealPortfolioPanel | null): PortfolioStepView | null {
  if (panel === null || panel.viewer !== "EXECUTOR") return null;
  const p = tmd.card.portfolio;
  const title = p.section;
  const consent = panel.consent ? p.consentOk : p.waitingConsent;
  if (panel.itemId !== null) {
    return { title, body: p.added, consent, add: null, lead: false, open: { label: p.open, href: to(`/executor/portfolio/${encodeURIComponent(panel.itemId)}`) }, note: null };
  }
  if (panel.photos === 0) return { title, body: p.body, consent, add: null, lead: false, open: null, note: p.noPhotos };
  return { title, body: p.body, consent, add: { label: p.add, href: to(`/executor/portfolio/from-deal/${encodeURIComponent(dealId)}`) }, lead: false, open: null, note: null };
}

/**
 * Покупателю завершённой выплатой сделки, пока он не выбирал, что видно в профиле мастера (флаг dealPortfolio; блок
 * покупателя v1): вход на экран выбора показа — там «фото: да» и есть разрешение мастеру. Без флага вход — с экрана отзыва;
 * при выключенных отзывах у покупателя иначе не было бы входа, а мастер ждёт разрешения. Выбор есть — строка «Показ в
 * профиле мастера: …» с «Изменить» (`showcaseLine`), блока нет.
 */
export function buyerPortfolioStep(dealId: string, showcase: { changeable: boolean; answered: boolean } | null): PortfolioStepView | null {
  if (showcase === null || !showcase.changeable || showcase.answered) return null;
  const p = ru.app.deal.showcase.portfolio;
  return { title: p.section, body: p.body, consent: null, add: { label: p.action, href: dealHrefs(dealId).showcase }, lead: true, open: null, note: null };
}
