import type { MeasurementTerms, OfferStatus, RequestStatus, Segment } from "@/generated/prisma/enums";
import { formatDate, formatDays, formatMonths } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { formatMoney, type StatusTone } from "@/kit";
import { kztToTiyn } from "@/modules/payments/client";
import { TZ_PATH, type OfferSort, type RequestDetails, type RequestPath } from "@/modules/requests/client";
import { isPastDay, todayAstana } from "@/platform/astana";
import { COUNTERTOPS, FACADES, HARDWARE, isKitchen, SEGMENT_NAMES, STYLES, type StyleKey } from "@/verticals/furniture";
import { to } from "../../../_shell/paths";
import { SUPPORT_HREF } from "../../../_shell/support";
import type { RequestState } from "../../../_parts/request-state";
import { offersNext } from "./pre-view";

// Вид карточки заявки покупателя (чистая логика без React и базы): «Сейчас / Дальше» по состоянию, предложения мастеров,
// «Что в заявке». Страница читает модули и отдаёт сюда готовые данные; тексты — `ru.app.requestCard` и `ru.app.buyer`.

const t = ru.app.requestCard;
const buyer = ru.app.buyer.home.now;

/** Порядок сортировки предложений: как у модуля (`OFFER_SORTS`), по умолчанию — дешевле (как в v1). */
export const SORTS = ["price", "duration", "rating"] as const satisfies readonly OfferSort[];
export const DEFAULT_SORT: OfferSort = "price";

/** Сортировка из адреса: неизвестное значение — по умолчанию. */
export function parseSort(value: string | undefined): OfferSort {
  return SORTS.find((s) => s === value) ?? DEFAULT_SORT;
}

const requestHref = (id: string) => to(`/requests/${encodeURIComponent(id)}`);

/** Адрес карточки с выбранной сортировкой. */
export const sortHref = (id: string, sort: OfferSort) => `${requestHref(id)}?${new URLSearchParams({ sort })}`;

/** Адрес мастера заявки для черновика. */
export const draftHref = (id: string) => `${to("/requests/new")}?${new URLSearchParams({ draft: id })}`;

// ─── «Сейчас / Дальше» ───────────────────────────────────────────────────────────────────────────────────────────────

export type NowKind = "draft" | "waiting" | "waiting-direct" | "offers" | "site-measuring" | "chosen" | "deal" | "done" | "cancelled";

export type NowInput = {
  id: string;
  mode: "TENDER" | "DIRECT";
  /** Путь заявки (`pathOf`): ТЗ или сценарий до договора. */
  path: RequestPath;
  /** Состояние заявки — общая `requestState` (то же, что на главной и в «Моих заявках»): что сейчас и сколько действующих предложений. */
  state: Pick<RequestState, "kind" | "liveOffers">;
  dealId: string | null;
  chosenOfferId: string | null;
  publishedAt: Date | null;
  now: Date;
  /** Мастер в деле смотрит прежнюю заявку (ADR-023, `cannotOrder`): позвать мастеров и отправить заново он не может. */
  noRepeat?: boolean;
};

export type NowView = {
  kind: NowKind;
  title: string;
  body?: string;
  next?: string;
  /** Единственное главное действие экрана; `null` — от человека ничего не нужно или действие в списке ниже. */
  primary: { label: string; href: string } | null;
  /** Второстепенное действие («Посмотреть мастеров»): ссылка рядом с «Сейчас», не главная кнопка. */
  secondary: { label: string; href: string } | null;
  /** Ответа нет больше суток: тихая ссылка «Написать в поддержку». */
  support: { label: string; href: string } | null;
};

/**
 * Что сейчас с заявкой — по общему состоянию `requestState` (таблица там). Главное действие — только когда есть куда
 * вести: на сделку или на выбранное предложение. «Пришло N предложений» (N — действующие) действия не имеет: действие —
 * сами карточки предложений ниже.
 */
export function nowView(i: NowInput): NowView {
  return { ...nowState(i), secondary: executorsLink(i), support: isLate(i) ? { label: t.now.support, href: SUPPORT_HREF } : null };
}

const DAY_MS = 24 * 3_600_000;

/**
 * Заявка опубликована сутки назад или раньше, а предложений нет: говорим, что можно сделать самому. Советы — для пути ТЗ
 * (позвать мастеров, отправить заново всем); сценарий до оферты (флаг preContractFlows) ждёт как обычно.
 */
function isLate(i: NowInput): boolean {
  return i.state.kind === "waiting" && i.path === TZ_PATH && i.publishedAt !== null && i.now.getTime() - i.publishedAt.getTime() >= DAY_MS;
}

/**
 * «Посмотреть мастеров» — у открытой заявки (ждёт предложений или они пришли) на всех мастеров, идущей путём ТЗ: общий
 * список мастеров с заявкой в адресе. Мастеру в деле её нет: позвать он никого не может. Главное действие экрана не меняет.
 */
function executorsLink(i: NowInput): NowView["secondary"] {
  const open = i.state.kind === "waiting" || i.state.kind === "choose";
  if (!open || i.noRepeat || i.mode !== "TENDER" || i.path !== TZ_PATH) return null;
  return { label: t.now.executors, href: `${to("/executors")}?${new URLSearchParams({ request: i.id })}` };
}

/** «Сейчас» без предложений: заявка всем мастерам или одному, обычное ожидание или больше суток. */
function waitingState(i: NowInput): Omit<NowView, "secondary" | "support"> {
  const direct = i.mode === "DIRECT";
  const texts = direct ? t.now.waitingDirect : t.now.waiting;
  const late = isLate(i);
  const { title, body } = late ? texts.late : texts;
  const next = late && i.noRepeat ? ru.oneRole.oldRequest.late : late ? texts.late.next : texts.next;
  return { kind: direct ? "waiting-direct" : "waiting", title, body, next, primary: null };
}

function nowState(i: NowInput): Omit<NowView, "secondary" | "support"> {
  const dealAction = (label: string) => (i.dealId ? { label, href: to(`/deals/${encodeURIComponent(i.dealId)}`) } : null);
  switch (i.state.kind) {
    case "draft":
      return { kind: "draft", ...buyer.draft, primary: { label: buyer.draft.action, href: draftHref(i.id) } };
    case "choose":
      // Сценарий до оферты (флаг preContractFlows): после выбора — его шаг (замер, проект…), а не сразу оферта.
      return { kind: "offers", title: buyer.offers.title(i.state.liveOffers), next: i.path === TZ_PATH ? t.now.offers.next : offersNext(i.path), primary: null };
    case "waiting":
      return waitingState(i);
    case "site-measuring":
      return { kind: "site-measuring", ...t.now.siteMeasuring, primary: null };
    case "chosen":
    case "measuring":
      return {
        kind: "chosen",
        title: buyer.requestChosen.title,
        next: buyer.requestChosen.next,
        primary: i.chosenOfferId ? { label: t.now.chosen.action, href: `${requestHref(i.id)}/offers/${encodeURIComponent(i.chosenOfferId)}` } : null,
      };
    case "deal":
      return { kind: "deal", title: t.now.deal.title, body: t.now.deal.body, primary: dealAction(t.now.deal.action) };
    case "done":
      return { kind: "done", title: t.now.done.title, body: t.now.done.body, primary: dealAction(t.now.deal.action) };
    case "cancelled":
      // Главное действие — «Отправить заново»: оно не ссылка, его рисует `RepeatRequest`.
      return { kind: "cancelled", title: t.now.cancelled.title, body: t.now.cancelled.body, ...(i.noRepeat ? {} : { next: t.now.cancelled.next }), primary: null };
  }
}

/**
 * Дата, к которой нужна мебель, прошла, а заявка ещё ждёт мастера (по дате Астаны; сегодня — ещё не прошла). Предложений
 * нет — сменить дату можно отменой и повторной отправкой (мастеру в деле, `noRepeat`, — нельзя); есть — отмена их
 * отклонила бы, поэтому срок обсуждают в чате.
 */
export function datePassedNotice(kind: RequestState["kind"], desiredDate: Date | null, { today = todayAstana(), noRepeat = false }: { today?: string; noRepeat?: boolean } = {}): { title: string; text: string } | null {
  if ((kind !== "waiting" && kind !== "choose") || desiredDate === null || !isPastDay(desiredDate, today)) return null;
  const p = t.datePassed;
  const date = formatDate(desiredDate);
  const noOffers = noRepeat ? ru.oneRole.oldRequest.datePassed : p.noOffers;
  return { title: p.title, text: kind === "choose" ? p.withOffers(date) : noOffers(date) };
}

/** Плашка «Заявка опубликована» — разово, после отправки из мастера, пока предложений нет. */
export function sentNotice(sent: boolean, status: RequestStatus, mode: "TENDER" | "DIRECT", offersCount: number): { title: string; text: string } | null {
  if (!sent || offersCount > 0 || (status !== "OPEN" && status !== "PLATFORM_MEASURING")) return null;
  return { title: mode === "DIRECT" ? t.sent.titleDirect : t.sent.title, text: t.sent.text };
}

// ─── Предложения ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Предложение в объёме, нужном списку (`listOffers` и действующая цена из `myOfferStates`). */
export type OfferInput = {
  id: string;
  status: OfferStatus;
  /** Торг по предложению идёт (`myOfferStates.live`): такое предложение действует. */
  live: boolean;
  /** Цена, которую видит покупатель сейчас (`myOfferStates.priceTiyn`): со сделкой — цена сделки, иначе — действующая цена мастера. */
  priceTiyn: bigint;
  /** По предложению создана сделка: цена подписывается «Цена сделки». */
  withDeal: boolean;
  /** Открытая цена торга и чья она (`myOfferStates.open`); `null` — на столе цены нет. */
  open: { party: "CLIENT" | "EXECUTOR"; amountTiyn: bigint } | null;
  durationDays: number;
  warrantyMonths: number;
  createdAt: Date;
  executor: { label: string; ratingAvg: number; reviewsCount: number; completedDeals: number };
  /** Условия замера (`listOffers`): строкой у предложения сценария до оферты. */
  measurementTerms?: MeasurementTerms;
  measurementFee?: number | null;
};

export type OfferRow = {
  id: string;
  href: string;
  label: string;
  priceTiyn: bigint;
  /** Подпись к цене: «Цена сделки» у предложения со сделкой; у остальных — без подписи (цена мастера). */
  priceLabel: string | null;
  rating: { value: number | null; count: number };
  /** «Срок: 30 дней», «Гарантия: 24 месяца», «Завершено сделок: 12»: каждая часть не переносится внутри себя. */
  terms: string[];
  /** Чего ждёт торг: «Вы предложили … — ждём ответа» или «Цена сейчас не действует»; иначе — `null`. */
  bargain: string | null;
  /** Условия замера строкой под условиями (сценарий до оферты, как `OfferCard` v1); иначе — `null`. */
  measurement: string | null;
  chip: { tone: StatusTone; text: string } | null;
};

const CHIPS: Partial<Record<OfferStatus, { tone: StatusTone; text: string }>> = {
  ACCEPTED: { tone: "accent", text: t.offers.status.accepted },
  DECLINED: { tone: "neutral", text: t.offers.status.declined },
};

/** Условия замера словами покупателя (как `termsText` v1); плата — целые тенге модуля, на экран — через тиыны. */
function measurementText(terms: MeasurementTerms, fee: number | null | undefined): string {
  const w = ru.app.buyerPreContract.offer.terms;
  return terms === "FEE_IF_NO_DEAL" ? w.FEE_IF_NO_DEAL(formatMoney(kztToTiyn(fee ?? 0))) : w[terms];
}

/** Состояние торга строкой; у сценария до оферты торга нет, хотя предложение действует. */
function bargainText(o: OfferInput, pre: boolean): string | null {
  if (pre || !o.live) return null;
  if (o.open === null) return t.offers.noPrice;
  return o.open.party === "CLIENT" ? t.offers.mine(formatMoney(o.open.amountTiyn)) : null;
}

/** `pre` — сценарий до оферты (флаг preContractFlows): цена предварительная («Предварительная цена»), строка условий замера. */
export function offerRow(requestId: string, o: OfferInput, pre = false): OfferRow {
  const parts = [t.offers.term(formatDays(o.durationDays)), t.offers.warranty(formatMonths(o.warrantyMonths))];
  if (o.executor.completedDeals > 0) parts.push(t.offers.deals(o.executor.completedDeals));
  return {
    id: o.id,
    href: `${requestHref(requestId)}/offers/${encodeURIComponent(o.id)}`,
    label: o.executor.label,
    priceTiyn: o.priceTiyn,
    priceLabel: o.withDeal ? t.offers.dealPrice : pre ? ru.app.buyerPreContract.offer.price : null,
    measurement: pre && o.measurementTerms ? measurementText(o.measurementTerms, o.measurementFee) : null,
    rating: { value: o.executor.reviewsCount > 0 ? o.executor.ratingAvg : null, count: o.executor.reviewsCount },
    terms: parts,
    bargain: bargainText(o, pre),
    chip: CHIPS[o.status] ?? null,
  };
}

export type OffersView = {
  rows: OfferRow[];
  sort: OfferSort;
  /** Сортировка нужна от двух предложений и только пока заявка открыта: у выбранного мастера сравнивать нечего. */
  sortable: boolean;
  /**
   * Раздел есть, только когда есть строки. Пустого раздела-заглушки нет: что предложения ещё придут и когда, говорит
   * «Сейчас / Дальше» (`now.waiting`) — вторая карточка повторяла бы её.
   */
  shown: boolean;
};

/**
 * «Дешевле» — по той цене, что показана (действующая цена торга или цена сделки), а не по первой цене отклика, как
 * сортирует модуль; при равной цене — быстрее, затем раньше присланное (как у модуля). Другие порядки — как отдал модуль.
 */
function byShownPrice(offers: readonly OfferInput[], sort: OfferSort): OfferInput[] {
  if (sort !== "price") return [...offers];
  return [...offers].sort((a, b) => (a.priceTiyn < b.priceTiyn ? -1 : a.priceTiyn > b.priceTiyn ? 1 : a.durationDays - b.durationDays || a.createdAt.getTime() - b.createdAt.getTime()));
}

/**
 * Список предложений. Пока заявка ждёт предложений (OPEN, замер площадки), в нём только действующие (`live`: торг идёт) —
 * отклонённые и закрытые не считаются и не показываются; у заявки со сделкой или отменённой — вся история с плашками.
 */
/** Заявка ждёт предложений: в списке только действующие, их можно сортировать и выбирать. */
const expectsOffers = (status: RequestStatus): boolean => status === "OPEN" || status === "PLATFORM_MEASURING";

export function offersView(i: { id: string; status: RequestStatus; pre?: boolean }, offers: readonly OfferInput[], sort: OfferSort): OffersView {
  const expecting = expectsOffers(i.status);
  const rows = byShownPrice(expecting ? offers.filter((o) => o.live) : offers, sort).map((o) => offerRow(i.id, o, i.pre === true));
  return { rows, sort, sortable: expecting && rows.length > 1, shown: rows.length > 0 };
}

/**
 * Сценарий подсказок карточки (спека 2026-12-15, §4.2): «buyer-offers» — только пока заявка ждёт цен. У заявки с выбранным
 * мастером, сделкой или отменённой цены уже не принимают — шаги «сравните» и «примите цену» были бы неправдой. Цен ещё
 * нет — целей на экране нет, сценарий не показывается и отметки не ставит.
 */
export function offersGuide(status: RequestStatus): "buyer-offers" | null {
  return expectsOffers(status) ? "buyer-offers" : null;
}

/** Сегменты сортировки: значение и подпись. */
export const sortOptions = (): { value: OfferSort; label: string }[] => SORTS.map((value) => ({ value, label: t.offers.sort[value] }));

// ─── Что в заявке ────────────────────────────────────────────────────────────────────────────────────────────────────

export type DetailRow = { label: string; value: string; stacked: boolean };

/** Заявка в объёме, нужном сводке (подмножество `getClientRequest` и `getDraft`). */
export type DetailsInput = {
  style: string | null;
  segment: Segment | null;
  details: RequestDetails;
  city: string | null;
  desiredDate: Date | null;
  wishes: string | null;
  /** Заявка для одного мастера: подпись «Исполнитель №N». */
  directLabel: string | null;
};

/** Значение материала: «не знаю» — явно, иначе название из справочника. */
function material(unknown: ReadonlySet<string>, key: "facade" | "countertop" | "hardware", value: string | undefined, names: Record<string, { name: string }>): string | null {
  if (unknown.has(key)) return t.details.unknown;
  return value ? (names[value]?.name ?? value) : null;
}

/**
 * Сводка заявки строками «подпись — значение»; пустое не показывается. Длинное (размеры, описание, пожелания) — стопкой:
 * в одну строку оно наезжало на подпись. Тип мебели («Что делаем») не выводится — он заголовок экрана. Место — только город
 * (ADR-016): адрес покупатель указывает в сделке, района и ЖК нет.
 */
export function detailRows(i: DetailsInput): DetailRow[] {
  const d = i.details;
  const unknown = new Set<string>(d.unknown ?? []);
  const size = unknown.has("size") ? t.details.unknown : d.widthCm || d.heightCm || d.depthCm ? t.details.sizeValue(d.widthCm, d.heightCm, d.depthCm) : null;
  const rows: [string, string | null | undefined, boolean?][] = [
    [t.details.directFor, i.directLabel],
    [t.details.segment, i.segment ? SEGMENT_NAMES[i.segment] : null],
    [t.details.style, i.style ? (STYLES[i.style as StyleKey]?.name ?? i.style) : null],
    [t.details.styleNote, d.styleNote, true],
    [t.details.size, size, true],
    [t.details.facade, material(unknown, "facade", d.facade, FACADES)],
    [t.details.countertop, material(unknown, "countertop", d.countertop, COUNTERTOPS)],
    [t.details.hardware, material(unknown, "hardware", d.hardware, HARDWARE)],
    [t.details.color, d.color],
    [t.details.extras, d.extras?.length ? d.extras.map((x) => ru.requests.extras[x]).join(", ") : null],
    [t.details.description, d.description, true],
    [t.details.city, i.city],
    [t.details.desiredDate, i.desiredDate ? formatDate(i.desiredDate) : null],
    [t.details.wishes, i.wishes, true],
  ];
  return rows.flatMap(([label, value, stacked]) => (value ? [{ label, value, stacked: stacked === true }] : []));
}

export type MissingInput = {
  /** Название заявки: что за мебель. */
  title: string;
  details: RequestDetails;
  /** Сколько фото помещения приложено. */
  photos: number;
  /** Размеры могут быть в файлах дизайн-проекта или в замере помещения: «не указаны» было бы неправдой. */
  sizesInFiles: boolean;
};

const MATERIALS = ["facade", "countertop", "hardware"] as const;

/**
 * Последняя строка «Что в заявке»: чего в ней нет — без этого у неподробной заявки пробел не виден, а мастер называет
 * только примерную цену. «Не знаю» — ответ, не пробел. Материалы — только у кухни: у стола фасадов может не быть. Форма
 * сохраняет ответы на все три материала вместе, а «Столешница не нужна» — отсутствием значения, поэтому при любом ответе
 * о материалах пробелов среди них нет. Всё указано — `null`.
 */
export function missingRow(i: MissingInput): DetailRow | null {
  const d = i.details;
  const unknown = new Set<string>(d.unknown ?? []);
  const names = t.details.missingNames;
  const noSize = !d.widthCm && !d.heightCm && !d.depthCm && !unknown.has("size") && !i.sizesInFiles;
  const answered = MATERIALS.some((key) => d[key] || unknown.has(key));
  const materials = isKitchen(i.title) && !answered ? MATERIALS : [];
  const missing = [...(noSize ? [names.size] : []), ...materials.map((key) => names[key]), ...(i.photos === 0 ? [names.photos] : [])];
  if (missing.length === 0) return null;
  return { label: t.details.missing, value: ru.app.requests.wizard.send.missing.list(missing), stacked: true };
}

export type Photo = { id: string; src: string | null };

/** Снимки помещения с описанием по порядку; снимок без адреса (ещё нельзя показать) пропускается. */
export function photoView(photos: readonly Photo[]): { id: string; src: string; alt: string }[] {
  const shown = photos.flatMap((p) => (p.src ? [{ id: p.id, src: p.src }] : []));
  return shown.map((p, index) => ({ ...p, alt: t.details.photoAlt(index + 1, shown.length) }));
}

// ─── Приглашённые мастера ────────────────────────────────────────────────────────────────────────────────────────────

/** Приглашение в объёме, нужном списку (`listInvitations`). */
export type InvitationInput = { publicNumber: number; label: string; status: "INVITED" | "DECLINED" | "OFFERED"; reason: string | null };

export type InvitationRow = { key: string; label: string; href: string; status: string };

/**
 * Мастер — ссылкой на его страницу; статус по ответу: «Ждём ответа», «Отказался: причина», «Прислал предложение». Заявка
 * больше не открыта — ответа не ждём: «Приглашение снято».
 */
export function invitationRows(list: readonly InvitationInput[], request: RequestStatus): InvitationRow[] {
  const s = t.invitations;
  const waiting = request === "OPEN" ? s.status.INVITED : s.revoked;
  return list.map((x) => ({
    key: String(x.publicNumber),
    label: x.label,
    href: to(`/executors/${x.publicNumber}`),
    status: x.status === "DECLINED" ? (x.reason?.trim() ? s.declined(x.reason.trim()) : s.declinedNoReason) : x.status === "INVITED" ? waiting : s.status.OFFERED,
  }));
}
