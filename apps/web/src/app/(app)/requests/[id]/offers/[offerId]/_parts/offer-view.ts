import { formatDate, formatDateTime, formatDays, formatMonths } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { kztToTiyn } from "@/modules/payments/client";
import type { NegotiationView, OfferDetail } from "@/modules/requests";
import { currentMasterPrice, flowRules, TZ_PATH } from "@/modules/requests/client";
import { to } from "../../../../../_shell/paths";

const t = ru.app.offer;

type Round = NegotiationView["rounds"][number];

/**
 * Состояние торга глазами покупателя — по тому, что отдаёт модуль (`getNegotiation` + статусы отклика и заявки):
 *
 * | kind            | когда                                                            | главное            | второстепенное   |
 * |-----------------|------------------------------------------------------------------|--------------------|------------------|
 * | `deal`          | цена принята, сделка есть (`dealId`)                             | «Открыть сделку»   | —                |
 * | `closed`        | торг не идёт (`live` = false) и сделки нет: заявка отменена,     | —                  | ссылка на заявку |
 * |                 | выбран другой мастер (отклик DECLINED) или иное — тогда          |                    | («К другим       |
 * |                 | «Предложение больше не действует»; с последней ценой торга       |                    | предложениям…»)  |
 * | `masterPrice`   | открыта цена мастера, покупатель цен ещё не называл              | «Принять X»        | «Предложить…»    |
 * | `masterCounter` | открыта цена мастера в ответ на цену покупателя                  | «Принять X»        | «Предложить…»    |
 * | `waiting`       | открыта своя цена, ждёт мастера                                  | —                  | «Отозвать…»      |
 * | `noPrice`       | торг идёт, открытой цены нет: отозвал мастер или сам покупатель  | «Предложить…»      | —                |
 *
 * Предложение мастера, отозванное целиком (отклик WITHDRAWN), модуль не отдаёт вовсе (`getOfferForClient` → NOT_FOUND):
 * экрана нет, страница отвечает 404.
 */
export type OfferState =
  | { kind: "deal"; dealId: string }
  | { kind: "closed"; reason: "requestCancelled" | "otherChosen" | "closed" }
  | { kind: "masterPrice" | "masterCounter" | "waiting"; proposalId: string; amountTiyn: bigint }
  | { kind: "noPrice"; by: "master" | "you" };

export type OfferStateInput = Pick<NegotiationView, "live" | "open" | "dealId"> & {
  rounds: readonly Pick<Round, "party" | "mine">[];
  offerStatus: OfferDetail["status"];
  requestStatus: OfferDetail["request"]["status"];
};

/** Чистая функция: состояние торга для экрана (правила переходов — в модуле; здесь только чтение). */
export function offerState(input: OfferStateInput): OfferState {
  if (input.dealId) return { kind: "deal", dealId: input.dealId };
  if (!input.live) {
    if (input.requestStatus === "CANCELLED") return { kind: "closed", reason: "requestCancelled" };
    if (input.offerStatus === "DECLINED") return { kind: "closed", reason: "otherChosen" };
    return { kind: "closed", reason: "closed" };
  }
  const open = input.open;
  if (open?.mine) return { kind: "waiting", proposalId: open.id, amountTiyn: open.amountTiyn };
  if (open) {
    const answered = input.rounds.some((r) => r.mine);
    return { kind: answered ? "masterCounter" : "masterPrice", proposalId: open.id, amountTiyn: open.amountTiyn };
  }
  return { kind: "noPrice", by: input.rounds.at(-1)?.mine ? "you" : "master" };
}

/** Главное действие экрана (не больше одного). */
export type PrimaryAction =
  | { kind: "accept"; proposalId: string; label: string; confirmTitle: string; confirmDescription: string }
  | { kind: "propose" }
  | { kind: "deal"; href: string; label: string }
  /** Сценарий до оферты (флаг preContractFlows): выбрать мастера без торга. */
  | { kind: "choose"; label: string; confirmTitle: string; confirmDescription: string };

/** Второстепенное действие: под карточкой «Сейчас», не в доке. У закрытого торга — ссылка на карточку заявки. */
export type SecondaryAction = { kind: "propose" } | { kind: "withdraw"; proposalId: string } | { kind: "link"; href: string; label: string };

export type MoneyView = {
  title: string;
  amountTiyn: bigint;
  /**
   * Подпись под суммой с пояснением («К оплате, без доплат · Что это?»), когда цена и «К оплате» совпадают — так и есть
   * при модели «без доплат» (ADR-015). Тогда строк нет: одна сумма три раза выглядела бы как расчёт, которого нет.
   */
  caption: string | null;
  /** Строки «Цена — К оплате» — только если суммы в смете разные. */
  rows: { label: string; amountTiyn: bigint; total?: true; explain?: true }[];
};

/** Цена мастера и ждёт ли она ответа: открытую можно просто принять, выше неё предложить нельзя. */
export type MasterPrice = { tiyn: bigint; open: boolean };

/** Состояние предложения на доофертном пути (флаг preContractFlows, торга нет): можно выбрать или этот мастер выбран. */
export type PreOfferState = { kind: "choose" } | { kind: "chosen" };

export type OfferViewModel = {
  /** Состояние торга; на доофертном пути — ещё «можно выбрать» и «выбран» (`PreOfferState`). */
  state: OfferState | PreOfferState;
  title: string;
  /** Подпись мастера ровно как её отдал модуль («Исполнитель №N»): строка под заголовком. */
  executorLabel: string;
  back: { href: string; label: string };
  now: { title: string; body?: string };
  next?: string;
  primary: PrimaryAction | null;
  secondary: SecondaryAction | null;
  /** Описание окна «Ваша цена»: что станет с открытой ценой мастера, если она есть. */
  proposeDescription: string;
  /** Последняя цена мастера для окна «Ваша цена»; `null` — торга нет (доофертный путь). */
  masterPrice: MasterPrice | null;
  /** Смета до сделки по цене, которую можно принять или ждать; у сделки и закрытого торга — нет (деньги — на экране сделки). */
  money: MoneyView | null;
  conditions: { label: string; value: string; stacked?: true }[];
  executor: { rating: { value: number | null; count: number }; deals: number; profileHref: string };
  chatHref: string;
  /** `text` — пометка исхода цены («Отозвана», «Принята», «Не принята»); у ждущей и заменённой — нет. */
  history: { title: string; time: string; text?: string; amountTiyn: bigint }[];
  /** Торг идёт, а размеров в заявке нет: совет уточнить их до принятия цены; иначе — `null`. */
  sizesHint: string | null;
};

function nowOf(state: OfferState, n: NegotiationView): Pick<OfferViewModel, "now" | "next"> {
  switch (state.kind) {
    case "masterPrice":
    case "masterCounter": {
      const s = t.now[state.kind];
      return { now: { title: s.title(formatMoney(state.amountTiyn)) }, next: s.next };
    }
    case "waiting":
      return { now: { title: t.now.waiting.title, body: t.now.waiting.body }, next: t.now.waiting.next };
    case "noPrice": {
      const s = state.by === "you" ? t.now.youWithdrew : t.now.masterWithdrew;
      return { now: { title: s.title, body: s.body }, next: s.next };
    }
    case "deal":
      // Цена сделки — принятая цена торга (state.priceTiyn модуля); статуса сделки и денег экран не знает.
      return { now: { title: t.now.deal.title, body: t.now.deal.body(formatMoney(n.priceTiyn)) } };
    case "closed": {
      // Почему закрыто и последняя цена торга (принятая, открытая или последняя названная — `priceTiyn` модуля).
      const s = t.now[state.reason];
      return { now: { title: s.title, body: `${s.body} ${t.now.lastPrice(formatMoney(n.priceTiyn))}` } };
    }
  }
}

function actionsOf(state: OfferState, n: NegotiationView, requestHref: string, sizesHint: string | null): Pick<OfferViewModel, "primary" | "secondary"> {
  switch (state.kind) {
    case "masterPrice":
    case "masterCounter": {
      const price = formatMoney(state.amountTiyn);
      return {
        primary: {
          kind: "accept",
          proposalId: state.proposalId,
          label: t.actions.accept(price),
          confirmTitle: t.acceptConfirm.title(price),
          confirmDescription: [t.acceptConfirm.description({ price: formatMoney(n.estimate.totalTiyn) }), sizesHint].filter(Boolean).join(" "),
        },
        secondary: n.can.propose ? { kind: "propose" } : null,
      };
    }
    case "waiting":
      return { primary: null, secondary: { kind: "withdraw", proposalId: state.proposalId } };
    case "noPrice":
      return { primary: n.can.propose ? { kind: "propose" } : null, secondary: null };
    case "deal":
      return { primary: { kind: "deal", href: to(`/deals/${encodeURIComponent(state.dealId)}`), label: t.actions.openDeal }, secondary: null };
    case "closed":
      // Следующий шаг — к заявке: у отменённой — сама заявка, иначе — другие предложения по ней.
      return {
        primary: null,
        secondary: { kind: "link", href: requestHref, label: state.reason === "requestCancelled" ? t.actions.toRequest : t.actions.toOthers },
      };
  }
}

/** Смета из `partyEstimate` модуля (n.estimate): цена и к оплате — без доплат (ADR-015). Ничего не считается здесь. */
function moneyOf(state: OfferState, n: NegotiationView): MoneyView | null {
  const master = state.kind === "masterPrice" || state.kind === "masterCounter";
  if (!master && state.kind !== "waiting") return null;
  const e = n.estimate;
  const title = master ? t.money.title : t.money.titleWaiting;
  if (e.priceTiyn === e.totalTiyn) return { title, amountTiyn: e.totalTiyn, caption: t.money.caption, rows: [] };
  return {
    title,
    amountTiyn: e.totalTiyn,
    caption: null,
    rows: [
      { label: master ? t.money.price.master : t.money.price.yours, amountTiyn: e.priceTiyn },
      { label: t.money.total, amountTiyn: e.totalTiyn, total: true, explain: true },
    ],
  };
}

function conditionsOf(offer: OfferDetail): OfferViewModel["conditions"] {
  const rows: OfferViewModel["conditions"] = [
    { label: t.conditions.duration, value: formatDays(offer.durationDays) },
    { label: t.conditions.warranty, value: formatMonths(offer.warrantyMonths) },
  ];
  const comment = offer.comment.trim();
  if (comment) rows.push({ label: t.conditions.comment, value: comment, stacked: true });
  return rows;
}

/** Пометка исхода цены по статусу; у ждущей ответа и заменённой встречной её нет. */
const OUTCOME: Partial<Record<Round["status"], string>> = t.history.status;

/**
 * История цены. Пометка — только у исхода: торг закрыт, а цена так и осталась ждать ответа (PROPOSED) — «Не принята»;
 * ждущая ответа и заменённая встречной — без пометки (это говорят заголовок экрана и следующая запись).
 */
function historyOf(n: NegotiationView): OfferViewModel["history"] {
  return n.rounds.map((r) => {
    const text = !n.live && r.status === "PROPOSED" ? t.history.notAccepted : OUTCOME[r.status];
    return { title: r.mine ? t.history.you : t.history.master, time: formatDateTime(r.createdAt), ...(text ? { text } : {}), amountTiyn: r.amountTiyn };
  });
}

/** Профиль мастера с адресом возврата: оттуда «Назад» и главная кнопка ведут к этому предложению. */
const profileHrefOf = (offer: OfferDetail): string =>
  to(`/executors/${offer.executor.publicNumber}?${new URLSearchParams({ request: offer.request.id, offer: offer.id })}`);

/**
 * Чистая view-модель экрана предложения: из `getOfferForClient` и `getNegotiation` — заголовок, «Сейчас / Дальше»,
 * действия по состоянию торга, смета покупателя, условия, мастер и история цены. Мастер — ровно как его отдал модуль
 * (`publicExecutorView`: «Исполнитель №N», без телефона, Instagram и ИИН/БИН). Суммы — тиыны из модуля.
 */
export function offerView(offer: OfferDetail, n: NegotiationView): OfferViewModel {
  const state = offerState({
    live: n.live,
    open: n.open,
    dealId: n.dealId,
    rounds: n.rounds,
    offerStatus: offer.status,
    requestStatus: offer.request.status,
  });
  const ex = offer.executor;
  const masterOpen = n.open && !n.open.mine ? n.open.amountTiyn : null;
  const requestHref = to(`/requests/${encodeURIComponent(offer.request.id)}`);
  const sizesHint = n.live && !offer.request.sizesKnown ? t.noSizes : null;
  return {
    state,
    title: t.title,
    executorLabel: ex.label,
    back: { href: requestHref, label: offer.request.title },
    ...nowOf(state, n),
    ...actionsOf(state, n, requestHref, sizesHint),
    proposeDescription: masterOpen === null ? t.propose.description : t.propose.masterPrice(formatMoney(masterOpen)),
    // Раунды идут старыми вперёд, правилу цены мастера нужны новые первыми.
    masterPrice: { tiyn: currentMasterPrice({ priceTiyn: offer.priceTiyn, deal: null, proposals: [...n.rounds].reverse() }), open: masterOpen !== null },
    money: moneyOf(state, n),
    conditions: conditionsOf(offer),
    executor: {
      rating: { value: ex.reviewsCount > 0 ? ex.ratingAvg : null, count: ex.reviewsCount },
      deals: ex.completedDeals,
      profileHref: profileHrefOf(offer),
    },
    chatHref: to(`/chats/${encodeURIComponent(offer.id)}`),
    history: historyOf(n),
    sizesHint,
  };
}

// ─── Сценарий до оферты (флаг preContractFlows) ─────────────────────────────────────────────────────────────────────

const p = ru.app.buyerPreContract.offer;

/** Заявка в объёме, нужном экрану предложения на доофертном пути (`getClientRequest`): выбранное предложение и сделка. */
export type PreOfferRequest = { chosenOfferId: string | null; dealId: string | null };

/** Условия замера по предложению (как `termsText` v1, словами покупателя). */
function termsOf(offer: Pick<OfferDetail, "measurementTerms" | "measurementFee">): string {
  if (offer.measurementTerms === "FEE_IF_NO_DEAL") return p.terms.FEE_IF_NO_DEAL(formatMoney(kztToTiyn(offer.measurementFee ?? 0)));
  return p.terms[offer.measurementTerms];
}

/**
 * Предложение мастера на доофертном пути (как карточка отклика v1 при флаге): торга нет, цена предварительная. Состояния:
 * можно выбрать (`canChoose` модуля) — «Выбрать и перейти к замеру» с подтверждением (в сценариях без выезда мастера —
 * «Выбрать этого мастера»); выбран — «Открыть заявку» (шаги там); сделка — «Открыть сделку»; выбран другой или заявка
 * закрыта — ссылка к заявке. Условия: предварительная цена, срок, гарантия, комментарий, условия замера. Смета и история
 * цены не показываются: оплаты здесь нет, цена — до замера. Путь ТЗ — `null` (экран торга).
 */
export function preOfferView(offer: OfferDetail, r: PreOfferRequest): OfferViewModel | null {
  const path = offer.request.path;
  if (path === TZ_PATH) return null;
  const ex = offer.executor;
  const requestHref = to(`/requests/${encodeURIComponent(offer.request.id)}`);
  const price = formatMoney(offer.priceTiyn);
  const mine = r.chosenOfferId === offer.id;
  const visit = flowRules(path).executorVisit;

  let state: OfferViewModel["state"];
  let now: OfferViewModel["now"];
  let primary: PrimaryAction | null = null;
  let secondary: SecondaryAction | null = null;
  if (mine && r.dealId) {
    state = { kind: "deal", dealId: r.dealId };
    // Цена сделки — итоговая (замер, проект), а не предварительная цена предложения: её показывает экран сделки.
    now = { title: t.now.deal.title };
    primary = { kind: "deal", href: to(`/deals/${encodeURIComponent(r.dealId)}`), label: t.actions.openDeal };
  } else if (offer.canChoose) {
    state = { kind: "choose" };
    now = { title: p.now.choose.title(price), body: p.now.choose.body };
    primary = {
      kind: "choose",
      label: visit ? p.choose.label : p.choose.labelNoVisit,
      confirmTitle: p.choose.dialog.title(ex.labelGen),
      confirmDescription: visit ? p.choose.dialog.body : p.choose.dialog.bodyNoVisit,
    };
  } else if (mine) {
    state = { kind: "chosen" };
    now = { ...p.now.chosen };
    primary = { kind: "deal", href: requestHref, label: p.toRequest };
  } else {
    const cancelled = offer.request.status === "CANCELLED";
    state = { kind: "closed", reason: cancelled ? "requestCancelled" : offer.status === "DECLINED" ? "otherChosen" : "closed" };
    now = cancelled ? { title: t.now.requestCancelled.title } : offer.status === "DECLINED" ? { ...p.now.declined } : { ...p.now.closed };
    secondary = { kind: "link", href: requestHref, label: cancelled ? t.actions.toRequest : t.actions.toOthers };
  }

  const conditions: OfferViewModel["conditions"] = [{ label: p.price, value: price }, ...conditionsOf(offer), { label: p.measurement, value: termsOf(offer), stacked: true }];
  return {
    state,
    title: t.title,
    executorLabel: ex.label,
    back: { href: requestHref, label: offer.request.title },
    now,
    primary,
    secondary,
    proposeDescription: t.propose.description,
    masterPrice: null,
    money: null,
    conditions,
    executor: {
      rating: { value: ex.reviewsCount > 0 ? ex.ratingAvg : null, count: ex.reviewsCount },
      deals: ex.completedDeals,
      profileHref: profileHrefOf(offer),
    },
    chatHref: to(`/chats/${encodeURIComponent(offer.id)}`),
    history: [],
    sizesHint: null,
  };
}

/** Отзыв о мастере на экране предложения: оценка словами, текст (уже очищен модулем) и дата. */
export type ReviewView = { id: string; rating: string; text: string; date: string };

/**
 * Отзывы о мастере (`offer.reviews` — `listExecutorReviews` модуля companies, как в v1): только при флаге `reviews`, иначе
 * `null` — раздела нет. Пустой текст отзыва — только оценка.
 */
export function reviewsView(reviews: readonly { id: string; rating: number; text: string | null; createdAt: Date }[], enabled: boolean): ReviewView[] | null {
  if (!enabled) return null;
  return reviews.map((r) => ({ id: r.id, rating: t.reviews.rating(r.rating), text: (r.text ?? "").trim(), date: formatDate(r.createdAt) }));
}
