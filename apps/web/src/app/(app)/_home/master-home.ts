import { ACTIVE_DEAL } from "@/features/deal-progress/active-deal";
import type { DealStatus } from "@/generated/prisma/enums";
import type { NextAction } from "@/modules/deal-core";
import type { KycState } from "@/modules/identity";
import { to } from "../_shell/paths";

/**
 * Что показать мастеру на главной: чистая логика без React и без обращений к модулям. Страница читает данные (сделки,
 * «что дальше», торг, новые заявки, документы и счёт) и отдаёт их сюда; функция выбирает одно «Сейчас», одно главное
 * действие и ссылку. Тексты — в `ru.app.masterRequests.home` (здесь только виды и адреса).
 *
 * Приоритет «Сейчас» (первое подходящее):
 *  1. сделка ждёт моего действия — написать позицию по спору, подписать акт, подписать оферту, дать согласие для банка,
 *     начать работу;
 *  2. покупатель ответил в торге своей ценой;
 *  3. есть новые заявки (на которые я ещё не отвечал);
 *  4. документы не загружены или отклонены; счёт для выплаты не указан; документы на проверке;
 *  5. идёт работа по сделке (сдать работу можно с экрана сделки; главной кнопки нет);
 *  6. по сделке ждём другую сторону, банк или оператора — словами карточки сделки (`ru.app.master.deal.now`);
 *  7. ничего.
 */

/** Сделка мастера в объёме, нужном главной. Порядок — как отдал модуль (свежие первыми). */
export type MasterDealInput = {
  id: string;
  title: string;
  status: DealStatus;
  hasOpenDispute: boolean;
  /** Открытый спор ждёт моей позиции (`DealListItem.needsPosition`). */
  needsPosition: boolean;
  /** «Что дальше» из модуля; `null` — не удалось прочитать (сделка всё равно показывается). */
  next: { action: NextAction; mine: boolean } | null;
  /** Оферта заключена, а согласия мастера для банка нет (`masterConsentMissing`): оплату закрывает он. */
  consentMissing: boolean;
  /** Оплата уже у мастера, а банк ещё проводит остальные операции (`masterPaid`). */
  paid: boolean;
  /** Ручной провайдер: покупатель пока только спросил, как перевести, — в банке подтверждать нечего. */
  manual: boolean;
};

/** Встречная цена покупателя по моему предложению: торг идёт, ход мой. */
export type MasterCounterInput = { requestId: string; requestTitle: string; amountTiyn: bigint };

/** Документы и счёт: читаются, только когда нет более срочного. `null` — не читались или не прочитались. */
export type MasterDocsInput = { kyc: KycState; payoutSet: boolean };

export type MasterHomeInput = {
  deals: readonly MasterDealInput[];
  counters: readonly MasterCounterInput[];
  /** Новые заявки: мастер ещё не отвечал. */
  freshCount: number;
  docs: MasterDocsInput | null;
};

/** Чего ждём по сделке; `unknown` — «что дальше» не прочиталось или шаг не из известных. */
export type MasterWait = "waitOffer" | "waitPay" | "payPending" | "waitAct" | "waitPayout" | "paid" | "settlement" | "dispute" | "unknown";

export type MasterNowKind =
  | "position"
  | "sign-offer"
  | "bank-consent"
  | "start"
  | "sign-act"
  | "counter"
  | "fresh"
  | "kyc"
  | "kyc-rejected"
  | "payout"
  | "kyc-pending"
  | "in-work"
  | "waiting"
  | "empty";

/** Главное действие: вид (подпись — `PRIMARY_LABEL` в `MasterHomeView`) и адрес. */
export type MasterPrimary = {
  kind: "position" | "signOffer" | "bankConsent" | "start" | "signAct" | "counter" | "fresh" | "kyc" | "kycRejected" | "payout";
  href: string;
};

export type MasterHomeView = {
  now: {
    kind: MasterNowKind;
    /** Сделка, о которой «Сейчас» (для названия); иначе `null`. */
    deal: MasterDealInput | null;
    counter: MasterCounterInput | null;
    /** Для `fresh`: сколько новых заявок. */
    freshCount: number;
    /** Для `waiting`: чего ждём; иначе `null`. */
    wait: MasterWait | null;
  };
  primary: MasterPrimary | null;
  /** Ссылка под «Сейчас», когда главного действия нет. */
  secondary: { href: string } | null;
};

const dealHref = (id: string) => to(`/deals/${encodeURIComponent(id)}`);
export const MASTER_HREFS = {
  fresh: to("/executor/requests?f=new"),
  kyc: to("/executor/profile/kyc"),
  payout: to("/executor/profile/payout"),
  company: to("/executor/profile"),
  requests: to("/executor/requests"),
} as const;

/** Шаги сделки, где ход мастера, по срочности: позиция по спору, акт, оферта, согласие для банка, начало работы. */
const DEAL_RULES: readonly { now: MasterNowKind; primary: MasterPrimary["kind"]; match: (d: MasterDealInput) => boolean }[] = [
  { now: "position", primary: "position", match: (d) => d.hasOpenDispute && d.needsPosition },
  { now: "sign-act", primary: "signAct", match: (d) => d.next?.action === "signActEcp" && d.next.mine },
  { now: "sign-offer", primary: "signOffer", match: (d) => d.next?.action === "signContract" && d.next.mine },
  { now: "bank-consent", primary: "bankConsent", match: (d) => d.consentMissing },
  { now: "start", primary: "start", match: (d) => d.next?.action === "startWork" && d.next.mine },
];

const base = (kind: MasterNowKind, rest: Partial<MasterHomeView["now"]> = {}): MasterHomeView["now"] => ({ kind, deal: null, counter: null, freshCount: 0, wait: null, ...rest });

/** Ожидания мастера по «что дальше». Возврат и раздел в списке сделок не различить: общее «банк проводит операции». */
const WAITS: Partial<Record<NextAction, MasterWait>> = {
  waitContractSignature: "waitOffer",
  waitPayment: "waitPay",
  waitPaymentConfirmation: "payPending",
  waitAct: "waitAct",
  waitPayout: "waitPayout",
  waitRefund: "settlement",
  waitDispute: "dispute",
};
function waitOf(d: MasterDealInput): MasterWait {
  if (d.hasOpenDispute) return "dispute";
  const wait = (d.next && WAITS[d.next.action]) ?? "unknown";
  if (wait === "payPending" && d.manual) return "waitPay";
  return wait === "waitPayout" && d.paid ? "paid" : wait;
}

/** Идущие сделки мастера: завершённые, отменённые и с возвратом в «Сейчас» не попадают. */
export const runningDeals = (deals: readonly MasterDealInput[]): MasterDealInput[] => deals.filter((d) => ACTIVE_DEAL.has(d.status));

function docsView(docs: MasterDocsInput | null): MasterHomeView | null {
  if (docs === null) return null;
  if (docs.kyc === "REJECTED") return { now: base("kyc-rejected"), primary: { kind: "kycRejected", href: MASTER_HREFS.kyc }, secondary: null };
  if (docs.kyc === "NOT_SUBMITTED") return { now: base("kyc"), primary: { kind: "kyc", href: MASTER_HREFS.kyc }, secondary: null };
  if (!docs.payoutSet) return { now: base("payout"), primary: { kind: "payout", href: MASTER_HREFS.payout }, secondary: null };
  if (docs.kyc === "PENDING") return { now: base("kyc-pending"), primary: null, secondary: { href: MASTER_HREFS.kyc } };
  return null;
}

/** Выбор «Сейчас», главного действия и ссылки по приоритету (см. шапку файла). */
export function masterHome({ deals, counters, freshCount, docs }: MasterHomeInput): MasterHomeView {
  const running = runningDeals(deals);
  // 1. Моё действие по сделке: самая срочная, при равенстве — самая свежая.
  for (const rule of DEAL_RULES) {
    const deal = running.find(rule.match);
    if (!deal) continue;
    const href = rule.primary === "position" ? `${dealHref(deal.id)}/dispute` : dealHref(deal.id);
    return { now: base(rule.now, { deal }), primary: { kind: rule.primary, href }, secondary: null };
  }
  // 2. Покупатель ответил своей ценой.
  const counter = counters[0];
  if (counter) {
    return { now: base("counter", { counter }), primary: { kind: "counter", href: to(`/executor/requests/${encodeURIComponent(counter.requestId)}`) }, secondary: null };
  }
  // 3. Новые заявки.
  if (freshCount > 0) return { now: base("fresh", { freshCount }), primary: { kind: "fresh", href: MASTER_HREFS.fresh }, secondary: null };
  // 4. Документы и счёт.
  const docsNow = docsView(docs);
  if (docsNow) return docsNow;
  // 5. Идёт работа: сдача — с экрана сделки.
  const working = running.find((d) => !d.hasOpenDispute && d.next?.action === "submitReady");
  if (working) return { now: base("in-work", { deal: working }), primary: null, secondary: { href: dealHref(working.id) } };
  // 6. Ждём: спор — раньше обычных ожиданий.
  const waiting = running.find((d) => d.hasOpenDispute) ?? running[0];
  if (waiting) return { now: base("waiting", { deal: waiting, wait: waitOf(waiting) }), primary: null, secondary: { href: dealHref(waiting.id) } };
  // 7. Ничего.
  return { now: base("empty"), primary: null, secondary: { href: MASTER_HREFS.company } };
}

/** Сколько сделок и новых заявок показывает главная; остальные — по ссылкам «Все сделки» и «Все заявки». */
export const SHOWN_DEALS = 2;
export const SHOWN_REQUESTS = 3;

/**
 * Сделки для блока на главной: до `SHOWN_DEALS`, первой — та, о которой «Сейчас» (если она идёт), дальше — как отдал
 * модуль (свежие первыми); `more` — сколько идущих сделок осталось за пределами блока («Все сделки»).
 */
export function shownDeals<T extends { id: string }>(running: readonly T[], nowId: string | null): { shown: T[]; more: number } {
  const first = running.find((d) => d.id === nowId);
  const ordered = first ? [first, ...running.filter((d) => d.id !== nowId)] : [...running];
  return { shown: ordered.slice(0, SHOWN_DEALS), more: Math.max(0, ordered.length - SHOWN_DEALS) };
}

/** Пункты готовности профиля мастера по порядку §4.5 (спека 2026-12-15): тексты — `masterGuides.readiness.items`. */
export const READINESS_ITEMS = ["documents", "payout", "about", "works", "price"] as const;
export type ReadinessItem = (typeof READINESS_ITEMS)[number];
export const READINESS_TOTAL = READINESS_ITEMS.length;
/** Опубликованных работ в портфолио, с которых пункт «работы» выполнен. */
export const READINESS_MIN_WORKS = 3;

/** Куда ведёт невыполненный пункт. */
export const READINESS_HREFS: Record<ReadinessItem, string> = {
  documents: MASTER_HREFS.kyc,
  payout: MASTER_HREFS.payout,
  about: MASTER_HREFS.company,
  works: to("/executor/portfolio"),
  price: MASTER_HREFS.requests,
};

/**
 * Данные готовности (читает `readinessInput`, `executor/_parts/readiness.ts`). `null` в поле — чтение не удалось: готовность
 * не показывается и «Профиль готов» не выдаётся.
 */
export type ReadinessInput = {
  docs: MasterDocsInput | null;
  /** «О себе» из профиля мастера. */
  about: string | null;
  /** Сколько работ портфолио опубликовано. */
  publishedWorks: number | null;
  /** Мастер назвал хоть одну цену (есть своё предложение). */
  offered: boolean | null;
};

export type MasterReadiness = {
  /** Выполненные / 5, вниз до целого (0–100). Та же формула, что у подписи `masterGuides.readiness.label(done, total)`. */
  percent: number;
  items: Record<ReadinessItem, boolean>;
  /** Первый невыполненный пункт; `href: null` — пункт совпадает с главным действием экрана (действие одно). */
  next: { item: ReadinessItem; href: string | null } | null;
  /** Сколько опубликованных работ не хватает до `READINESS_MIN_WORKS`; 0 — хватает. */
  worksLeft: number;
};

/**
 * Готовность профиля мастера (спека 2026-12-15, §4.5) — вместо прежних «Первых шагов» мастера. Пункты — только то, чего
 * нет по умолчанию: документы на проверке или проверены (отказ — нет), счёт для оплаты указан, «О себе» не пустое после
 * `trim`, не меньше 3 опубликованных работ, названа первая цена. Имя и город не считаются: они всегда заполнены. Хоть
 * одно чтение не удалось — `null` (блока нет). `primaryHref` — главное действие экрана (`null` — его нет).
 */
export function masterReadiness({ docs, about, publishedWorks, offered, primaryHref }: ReadinessInput & { primaryHref: string | null }): MasterReadiness | null {
  if (docs === null || about === null || publishedWorks === null || offered === null) return null;
  const items: Record<ReadinessItem, boolean> = {
    documents: docs.kyc === "PENDING" || docs.kyc === "VERIFIED",
    payout: docs.payoutSet,
    about: about.trim() !== "",
    works: publishedWorks >= READINESS_MIN_WORKS,
    price: offered,
  };
  const done = READINESS_ITEMS.filter((item) => items[item]).length;
  const item = READINESS_ITEMS.find((key) => !items[key]);
  const href = item === undefined ? null : READINESS_HREFS[item];
  return {
    percent: Math.floor((done * 100) / READINESS_TOTAL),
    items,
    next: item === undefined ? null : { item, href: href === primaryHref ? null : href },
    worksLeft: Math.max(0, READINESS_MIN_WORKS - publishedWorks),
  };
}

/** Профиль готов на 100% — для «Профиль готов» (B4: `pendingMilestones`, `profileReady`); чтение не удалось — нет. */
export const profileReady = (input: ReadinessInput): boolean => masterReadiness({ ...input, primaryHref: null })?.percent === 100;
