import { ACTIVE_DEAL } from "@/features/deal-progress/active-deal";
import type { DealStatus, RequestMode, RequestStatus } from "@/generated/prisma/enums";
import type { NextAction } from "@/modules/deal-core";
import { readyOverdue, startLate } from "@/modules/deal-core/client";
import { todayAstana } from "@/platform/astana";
import { to } from "../_shell/paths";
import { requestState, type RequestOfferInput } from "../_parts/request-state";

// Ход и тон плашки сделки — общие с экранами сделок (`../_parts/deal-summary`).
export { dealProgress, type DealProgress } from "../_parts/deal-summary";

/**
 * Что показать покупателю на главной: чистая логика без React и без обращений к модулям. Страница читает данные
 * (заявки, сделки, «что дальше» по сделке) и отдаёт их сюда; функция выбирает одно «Сейчас», одно главное действие и
 * то, что идёт ниже. Тексты — в `ru.app.buyer.home` (здесь только виды и адреса).
 */

/** Сделка покупателя в объёме, нужном главной. Порядок — как отдал модуль (свежие первыми). */
export type HomeDealInput = {
  id: string;
  title: string;
  status: DealStatus;
  hasOpenDispute: boolean;
  /** Открытый спор ждёт моей позиции (`DealListItem.needsPosition`). */
  needsPosition: boolean;
  /** Перевод по реквизитам запрошен, поступления ещё нет: сумма к переводу, тиыны; иначе `null`. */
  transferTiyn: bigint | null;
  /** Деньги по журналу уже внесены (всё, кроме «ждём оплату»): первые шаги больше не нужны. */
  paid: boolean;
  /** Деньги уходят мастеру (журнал), целиком или частью: «ждём возврат» модуля тогда — решение спора, а не возврат денег. */
  payout?: boolean;
  /** «Что дальше» из модуля; `null` — не удалось прочитать (сделка всё равно показывается). */
  next: { action: NextAction; mine: boolean } | null;
  /** Шаг — оплата, но она закрыта до согласия мастера для банка (`payWaitsMaster`): это ожидание, а не моё действие. */
  payWaitsMaster?: boolean;
  /** Когда оплачено и плановая готовность: по ним видно, что мастер опаздывает (`lateSince`). */
  paidAt?: Date | null;
  plannedReadyAt?: Date | null;
};

/** Заявка покупателя; порядок — как отдал модуль (свежие первыми). */
export type HomeRequestInput = {
  id: string;
  number: number;
  title: string;
  status: RequestStatus;
  /** На всех мастеров или одному: ждём предложений или ответа. */
  mode: RequestMode;
  /** Предложения заявки (`myOfferStates`): по ним `requestState` считает действующие — то же, что в «Моих заявках» и карточке. */
  offers: readonly RequestOfferInput[];
  /** Обложка заявки — первое фото помещения (адрес из модуля); `null` — фото нет. Только для миниатюры в списке. */
  cover?: string | null;
};

export type HomeInput = { deals: readonly HomeDealInput[]; requests: readonly HomeRequestInput[] };

/** Что стоит в карточке «Сейчас». */
export type NowKind =
  | "sign-offer"
  | "pay"
  | "accept"
  | "review"
  | "deal-dispute"
  | "deal-transfer"
  | "deal-waiting"
  | "deal-unknown"
  | "offers"
  | "draft"
  | "request-waiting"
  | "request-chosen"
  | "empty";

/** Единственное главное действие экрана: какой подписью (ключ в `ru.app.buyer.home.now`) и куда. */
export type PrimaryAction = { kind: "signOffer" | "pay" | "accept" | "position" | "review" | "offers" | "draft" | "order"; href: string };

export type BuyerHomeView = {
  now: {
    kind: NowKind;
    /** Для `deal-waiting`: что именно ждём (подпись); `null` — общая. */
    waitAction: WaitAction | null;
    /** Для `deal-waiting`: мастер опаздывает — день оплаты (не начал) или срок готовности (не сдал); `null` — всё по плану. */
    lateSince: Date | null;
    /** Для `deal-transfer`: сколько перевести, тиыны. */
    transferTiyn: bigint | null;
    /** Для `offers`: сколько действующих предложений. */
    offersCount: number;
    /** Заявка, о которой говорит «Сейчас» (для названия и отдельной карточки в списке). */
    request: HomeRequestInput | null;
  };
  /** Одно главное действие или `null`, когда от человека ничего не нужно. */
  primary: PrimaryAction | null;
  /** Второстепенная ссылка под «Сейчас» (заявка или сделка): `null`, если не нужна. */
  secondary: { href: string } | null;
  /** Сделка для карточки со сделкой: та, о которой «Сейчас», иначе самая свежая из идущих. */
  deal: HomeDealInput | null;
  /** Сколько сделок идёт и сколько всего: идущих больше, чем карточек на экране, — нужна ссылка «Все сделки». */
  dealCounts: { running: number; all: number };
  /** До двух живых заявок для списка; заявка из «Сейчас» отдельной карточкой не повторяется. */
  requests: HomeRequestInput[];
  /** Первые шаги; `null` — у человека уже есть оплаченная сделка. */
  firstSteps: Record<StepKey, FirstStepState> | null;
};

export type FirstStepState = { done: boolean; href?: string };

/** Путь до оплаты по порядку: без подписанной оферты оплатить нельзя (`nextStep` модуля сделки). */
const STEP_KEYS = ["order", "master", "sign", "pay"] as const;
type StepKey = (typeof STEP_KEYS)[number];

/** Какое действие от покупателя; порядок — срочность между разными сделками. Отзыв не срочный: он последний в `pick`. */
const MINE: readonly { action: NextAction; now: NowKind; primary: PrimaryAction["kind"] }[] = [
  { action: "pay", now: "pay", primary: "pay" },
  { action: "signAct", now: "accept", primary: "accept" },
  { action: "signContract", now: "sign-offer", primary: "signOffer" },
];

/** Ожидание другой стороны или банка, у которого есть своя подпись; остальное — общая. */
export const WAIT_ACTIONS = [
  "waitContractSignature",
  "waitPaymentConfirmation",
  "waitStart",
  "waitReady",
  "waitMasterActSignature",
  "waitPayout",
  "waitRefund",
] as const satisfies readonly NextAction[];
/** Ожидание другой стороны: шаги модуля и закрытая до согласия мастера оплата (`waitMasterBank`). */
export type WaitAction = (typeof WAIT_ACTIONS)[number] | "waitMasterBank";
const waitOf = (action: NextAction | undefined): WaitAction | null => WAIT_ACTIONS.find((w) => w === action) ?? null;

/** Мастер опаздывает (правило карточки сделки): с какого дня; `null` — в срок или ждём не его. */
function lateSince(deal: HomeDealInput, today: string): Date | null {
  if (deal.next?.action === "waitStart" && deal.paidAt && startLate(deal.paidAt, today)) return deal.paidAt;
  if (deal.next?.action === "waitReady" && deal.plannedReadyAt && readyOverdue(deal.plannedReadyAt, today)) return deal.plannedReadyAt;
  return null;
}

/**
 * Живая заявка без сделки. CONTRACTING и CLOSED — сделка по заявке уже создана (оферта), её показывает карточка сделки,
 * поэтому в «Мои заявки» и в «Сейчас» такая заявка не попадает.
 */
const LIVE_REQUEST: ReadonlySet<RequestStatus> = new Set(["PLATFORM_MEASURING", "OPEN", "OFFER_CHOSEN", "MEASURING"]);
const CHOSEN_REQUEST: ReadonlySet<RequestStatus> = new Set(["OFFER_CHOSEN", "MEASURING"]);
const WITH_DEAL_REQUEST: ReadonlySet<RequestStatus> = new Set(["CONTRACTING", "CLOSED"]);

const dealHref = (id: string) => to(`/deals/${encodeURIComponent(id)}`);
const requestHref = (id: string) => to(`/requests/${encodeURIComponent(id)}`);
const draftHref = (id: string) => to(`/requests/new?draft=${encodeURIComponent(id)}`);
const ORDER_HREF = to("/requests/new");

type Now = BuyerHomeView["now"];
type Picked = { now: Now; primary: PrimaryAction | null; secondary: { href: string } | null; deal: HomeDealInput | null };

const nowOf = (kind: NowKind, rest: Partial<Now> = {}): Now => ({ kind, waitAction: null, lateSince: null, transferTiyn: null, offersCount: 0, request: null, ...rest });

/**
 * Выбор «Сейчас» по приоритету: (1) сделка ждёт действия покупателя; (2) спор, запрошенный перевод, ожидание другой
 * стороны; (3) заявка с предложениями; (4) отправленная заявка; (5) черновик; (6) отзыв; (7) пусто.
 */
function pick({ deals, requests }: HomeInput, today: string): Picked {
  // (1) Моё действие по сделке: самая срочная, при равенстве — самая свежая.
  for (const rule of MINE) {
    const deal = deals.find((d) => d.next?.mine === true && d.next.action === rule.action && !d.payWaitsMaster);
    if (deal) return { now: nowOf(rule.now), primary: { kind: rule.primary, href: dealHref(deal.id) }, secondary: null, deal };
  }
  const running = deals.filter((d) => ACTIVE_DEAL.has(d.status));
  // (2) Спор — раньше обычного ожидания; из споров — тот, что ждёт моей позиции.
  const dispute = running.find((d) => d.hasOpenDispute && d.needsPosition) ?? running.find((d) => d.hasOpenDispute);
  if (dispute) {
    const now = nowOf("deal-dispute");
    if (dispute.needsPosition) return { now, primary: { kind: "position", href: `${dealHref(dispute.id)}/dispute` }, secondary: null, deal: dispute };
    return { now, primary: null, secondary: { href: dealHref(dispute.id) }, deal: dispute };
  }
  // Перевод по реквизитам делает покупатель: такая сделка раньше тех, где ждут мастера или банк.
  const transfer = running.find((d) => d.transferTiyn !== null);
  if (transfer) {
    return { now: nowOf("deal-transfer", { transferTiyn: transfer.transferTiyn }), primary: null, secondary: { href: dealHref(transfer.id) }, deal: transfer };
  }
  // Опоздавший мастер — раньше сделок, где всё по плану: молчать о нём и писать «ничего не требуется» нельзя.
  const waiting = running.find((d) => lateSince(d, today)) ?? running[0];
  if (waiting) {
    if (waiting.payWaitsMaster) return { now: nowOf("deal-waiting", { waitAction: "waitMasterBank" }), primary: null, secondary: null, deal: waiting };
    // «От вас ничего не требуется» — только при известном «чужом ходе»; не знаем (или действие не из известных) — открыть сделку.
    if (waiting.next === null || waiting.next.mine) {
      return { now: nowOf("deal-unknown"), primary: null, secondary: { href: dealHref(waiting.id) }, deal: waiting };
    }
    const late = lateSince(waiting, today);
    const byDispute = waiting.next.action === "waitRefund" && waiting.payout === true;
    const now = nowOf("deal-waiting", { waitAction: byDispute ? null : waitOf(waiting.next.action), lateSince: late });
    return { now, primary: null, secondary: late && { href: dealHref(waiting.id) }, deal: waiting };
  }
  // (3) Заявка с действующими предложениями (то же правило, что у плашки заявки: `requestState`).
  const offered = requests.find((r) => requestState(r).kind === "choose");
  if (offered) {
    const now = nowOf("offers", { offersCount: requestState(offered).liveOffers, request: offered });
    return { now, primary: { kind: "offers", href: requestHref(offered.id) }, secondary: null, deal: null };
  }
  // (4) Живая заявка: ждём мастеров или идёт с выбранным.
  const live = requests.find((r) => LIVE_REQUEST.has(r.status));
  if (live) {
    const kind = CHOSEN_REQUEST.has(live.status) ? "request-chosen" : "request-waiting";
    return { now: nowOf(kind, { request: live }), primary: null, secondary: { href: requestHref(live.id) }, deal: null };
  }
  // (5) Черновик.
  const draft = requests.find((r) => r.status === "DRAFT");
  if (draft) return { now: nowOf("draft", { request: draft }), primary: { kind: "draft", href: draftHref(draft.id) }, secondary: null, deal: null };
  // (6) Отзыв по завершённой сделке.
  const review = deals.find((d) => d.next?.mine === true && d.next.action === "leaveReview");
  if (review) return { now: nowOf("review"), primary: { kind: "review", href: dealHref(review.id) }, secondary: null, deal: review };
  // (7) Ничего нет.
  return { now: nowOf("empty"), primary: { kind: "order", href: ORDER_HREF }, secondary: null, deal: null };
}

/** Что показать на главной покупателя; `today` — дата Астаны. */
export function buyerHome(input: HomeInput, today: string = todayAstana()): BuyerHomeView {
  const { deals, requests } = input;
  const picked = pick(input, today);
  const running = deals.filter((d) => ACTIVE_DEAL.has(d.status));
  // Карточка сделки: та, о которой «Сейчас»; иначе самая свежая из идущих.
  const deal = picked.deal ?? running[0] ?? null;

  const listed = requests.filter((r) => (LIVE_REQUEST.has(r.status) || r.status === "DRAFT") && r.id !== picked.now.request?.id).slice(0, 2);

  // Первые шаги считаем по идущим и завершённым сделкам: отменённая или возвращённая путь не продвигает.
  const counted = deals.filter((d) => d.status !== "CANCELLED" && d.status !== "REFUNDED");
  const paid = counted.some((d) => d.paid);
  const ordered = requests.some((r) => LIVE_REQUEST.has(r.status) || WITH_DEAL_REQUEST.has(r.status)) || counted.length > 0;
  const chosen = counted.length > 0 || requests.some((r) => CHOSEN_REQUEST.has(r.status) || WITH_DEAL_REQUEST.has(r.status));
  // Своя подпись стоит, когда сделка ждёт уже не её (в том числе подписи мастера); «что дальше» неизвестно — не стоит.
  const signed = counted.some((d) => d.next !== null && d.next.action !== "signContract");
  const dealLink = running[0] ? { href: dealHref(running[0].id) } : {};
  const steps: Record<StepKey, FirstStepState> = {
    order: { done: ordered, href: ORDER_HREF },
    master: { done: chosen, ...(requests.length > 0 ? { href: to("/requests") } : {}) },
    sign: { done: signed, ...dealLink },
    pay: { done: false, ...dealLink },
  };
  // Ссылка только у будущих шагов: текущий (первый невыполненный) — это и есть главное действие «Сейчас».
  const current = STEP_KEYS.find((k) => !steps[k].done);
  if (current) steps[current] = { done: false };
  for (const k of STEP_KEYS) if (steps[k].done) steps[k] = { done: true };
  const firstSteps = paid ? null : steps;

  return { now: picked.now, primary: picked.primary, secondary: picked.secondary, deal, dealCounts: { running: running.length, all: deals.length }, requests: listed, firstSteps };
}
