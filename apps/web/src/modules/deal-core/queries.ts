import type { Prisma } from "@/generated/prisma/client";
import type { DealStatus } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { scopeHistory } from "@/modules/audit";
import { fileUrl, fileViews, previewUrl } from "@/modules/files";
import type { CurrentUser } from "@/modules/identity";
import { LEDGER_INCLUDE, ledgerEntries, moneyFacts, toLedgerEntry, moneyHistoryOf, partyEstimate, projectMoney, type MoneyBlock, type MoneyFacts, type MoneyHistoryItem, type PartyEstimate } from "@/modules/payments";
import { db, type Db } from "@/platform/db";
import { env } from "@/platform/env";
import { fail } from "@/platform/errors";
import { isEnabled } from "@/platform/features";
import { logger } from "@/platform/logger";
import { nextStep, type NextStep } from "./next-step";
import { executorDisplayOf, executorDisplays } from "./ports";
import { needsPosition } from "./dispute-position";
import { plannedReadyAt, warrantyUntil } from "./schedule";
import { partiesDone } from "./signatures";
import { signingFlags } from "./signing-flags";
import { roleIn, scopeOf } from "./state";
import { checkTransition, DISPUTABLE, type DealContext } from "./transitions";

/**
 * Чтения для экранов /deals и /deals/[id] и данные для документов. Доступ (IDOR): покупатель — свои сделки,
 * мастер — свои, оператор — все; чужая сделка — «не найдено». Подпись мастера — companies.executorDisplay
 * («Исполнитель №N» или наименование в режиме «имя показано», ADR-006).
 */

type Party = "CLIENT" | "EXECUTOR";

function dealsWhere(user: CurrentUser): Prisma.DealWhereInput {
  if (user.role === "OPERATOR") return {};
  const asExecutor: Prisma.DealWhereInput[] = user.executor ? [{ executorId: user.executor.id }] : [];
  return { OR: [{ clientId: user.id }, ...asExecutor] };
}

/** Кем человек был в сделке — по самой сделке, а не по активной роли (самосделок нет). */
function partyOf(userId: string, deal: { clientId: string; executor: { userId: string } }): Party | null {
  if (deal.clientId === userId) return "CLIENT";
  return deal.executor.userId === userId ? "EXECUTOR" : null;
}

/** Сторона сделки в любой роли (для перехода на переключение роли). Чужая или несуществующая — null. */
export async function dealPartyOf(user: CurrentUser, dealId: string): Promise<Party | null> {
  const deal = await db.deal.findUnique({ where: { id: dealId }, select: { clientId: true, executor: { select: { userId: true } } } });
  return deal ? partyOf(user.id, deal) : null;
}

/** Номера сделок, где человек — сторона (в любой роли), по id: для «Моих данных» (согласия банку к сделкам). */
export async function dealNumbersOf(user: Pick<CurrentUser, "id">, dealIds: string[]): Promise<Map<string, number>> {
  if (dealIds.length === 0) return new Map();
  const deals = await db.deal.findMany({
    where: { id: { in: dealIds }, OR: [{ clientId: user.id }, { executor: { userId: user.id } }] },
    select: { id: true, number: true },
  });
  return new Map(deals.map((d) => [d.id, d.number]));
}

/** Номер и название своих сделок по id (экран «Мои данные»: согласие по сделке); чужие и несуществующие — не попадают. */
export async function dealRefsOf(user: Pick<CurrentUser, "id">, dealIds: string[]): Promise<Map<string, { number: number; title: string }>> {
  if (dealIds.length === 0) return new Map();
  const deals = await db.deal.findMany({
    where: { id: { in: dealIds }, OR: [{ clientId: user.id }, { executor: { userId: user.id } }] },
    select: { id: true, number: true, title: true },
  });
  return new Map(deals.map((d) => [d.id, { number: d.number, title: d.title }]));
}

/** Последний спор сделки: открыт ли он — одно правило для списка, главной и экрана сделки. */
const LAST_DISPUTE = { orderBy: { createdAt: "desc" }, take: 1 } as const satisfies Prisma.Deal$disputesArgs;
const lastDisputeOpen = (disputes: readonly { status: string }[]) => disputes[0]?.status === "OPEN";

/** Кто открыл спор — по самой сделке: активная роль человека с двумя ролями могла смениться. */
const openedBy = (dispute: { openedById: string }, deal: { clientId: string }): Party => (dispute.openedById === deal.clientId ? "CLIENT" : "EXECUTOR");

export type DealListItem = {
  id: string;
  number: number;
  title: string;
  status: DealStatus;
  priceTiyn: bigint;
  /** Своя смета: покупателю — к оплате, мастеру — к выплате; оператору — к оплате. */
  estimate: PartyEstimate;
  money: MoneyBlock;
  /** Оферта заключена — подписали обе стороны (`signedAt`): до этого ход сделки стоит на подписи, после — на оплате. */
  signed: boolean;
  /** Последний спор по сделке открыт — то же правило, что у экрана сделки (виден серый ход сделки). */
  hasOpenDispute: boolean;
  /** Открытый спор ждёт позиции смотрящего: открыла его другая сторона, а своей позиции ещё нет. */
  needsPosition: boolean;
  /** Когда оплачено и плановая готовность (от начала работ) — по ним видно, что мастер опаздывает (`startLate`, `readyOverdue`). */
  paidAt?: Date | null;
  plannedReadyAt?: Date | null;
  /** Провайдер оплаты сделки: `MANUAL` — ручной перевод (плашка «Запрос отправлен»). */
  paymentProvider: DealView["paymentProvider"];
  executorLabel: string;
  updatedAt: Date;
  myRole: Party | null;
};

export async function listDeals(user: CurrentUser): Promise<DealListItem[]> {
  const deals = await db.deal.findMany({
    where: dealsWhere(user),
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      executor: { select: { publicNumber: true, userId: true } },
      transactions: { orderBy: { seq: "asc" }, include: LEDGER_INCLUDE },
      disputes: LAST_DISPUTE,
    },
  });
  const shown = await executorDisplays(db, deals.map((d) => d.executorId));
  return deals.map((d) => {
    const myRole = user.role === "OPERATOR" ? null : partyOf(user.id, d);
    const dispute = d.disputes[0];
    return {
      id: d.id,
      number: d.number,
      title: d.title,
      status: d.status,
      priceTiyn: d.priceTiyn,
      estimate: partyEstimate(myRole ?? "CLIENT", d.priceTiyn),
      money: projectMoney(d.transactions.map(toLedgerEntry), d),
      signed: d.signedAt !== null,
      hasOpenDispute: lastDisputeOpen(d.disputes),
      needsPosition: dispute !== undefined && needsPosition(myRole ?? "OPERATOR", { ...dispute, openedBy: openedBy(dispute, d) }),
      paidAt: d.paidAt,
      plannedReadyAt: plannedReadyAt(d),
      paymentProvider: d.paymentProvider,
      executorLabel: shown.get(d.executorId)?.label ?? ru.common.executorLabel(d.executor.publicNumber),
      updatedAt: d.updatedAt,
      myRole,
    };
  });
}

const viewInclude = {
  client: { select: { displayName: true } },
  executor: { select: { publicNumber: true, userId: true } },
  request: {
    select: {
      style: true,
      details: true,
      city: true,
      furnitureType: { select: { slug: true } },
      photos: { where: { purpose: "REQUEST_ROOM" }, orderBy: { sortOrder: "asc" }, select: { id: true, provider: true, storageKey: true } },
    },
  },
  deliveryPhotos: { orderBy: { sortOrder: "asc" }, select: { id: true, provider: true, storageKey: true } },
  progressReports: { orderBy: { createdAt: "asc" }, include: { photos: { orderBy: { sortOrder: "asc" }, select: { id: true, provider: true, storageKey: true } } } },
  documents: { where: { status: { not: "SUPERSEDED" } }, orderBy: { version: "desc" }, include: { signatures: { select: { party: true } }, handSignatures: { select: { party: true } } } },
  disputes: LAST_DISPUTE,
  review: true,
} as const satisfies Prisma.DealInclude;

type Loaded = Prisma.DealGetPayload<{ include: typeof viewInclude }>;

async function photoUrls(photos: { id: string; provider: string; storageKey: string }[]) {
  const out: { id: string; src: string }[] = [];
  for (const p of photos) {
    try {
      out.push({ id: p.id, src: await fileUrl(p) });
    } catch (error) {
      logger.warn("deal photo url failed", { fileId: p.id, error });
    }
  }
  return out;
}

/**
 * Свой дизайн-проект покупателя из заявки сделки — обеим сторонам (и оператору) в виде файлов для экрана. Скрытые
 * оператором файлы не отдаются вовсе: маршрут скачивания проверяет только подпись ссылки. PDF скачивается как
 * `design-N.pdf` (исходное имя не хранится). Отдельный запрос: `viewInclude` выбирает фото помещения той же связи.
 */
async function designFiles(requestId: string) {
  const files = await db.storedFile.findMany({
    where: { requestId, purpose: "REQUEST_DESIGN", hiddenAt: null },
    orderBy: { sortOrder: "asc" },
    select: { id: true, provider: true, storageKey: true, contentType: true },
  });
  return fileViews(files, (n) => `design-${n}.pdf`);
}

/** signedBy — стороны, поставившие ВСЕ свои требуемые подписи (таблица signatures.ts), а не любую одну. */
function docView(deal: Loaded, kind: "CONTRACT" | "ACCEPTANCE_ACT") {
  const doc = deal.documents.find((d) => d.kind === kind);
  if (!doc) return null;
  const have = { hand: doc.handSignatures.map((s) => s.party), ecp: doc.signatures.map((s) => s.party) };
  const signedBy = partiesDone(kind, signingFlags(), have);
  return { id: doc.id, number: doc.number, status: doc.status, version: doc.version, sha256: doc.sha256, signedBy };
}

/** Обложка сделки: фото самого свежего отчёта хода работ с фото (уменьшенная копия) и название этого отчёта. */
export type ReportPhoto = { id: string; src: string; reportTitle: string };

/**
 * Лёгкое чтение обложки сделки (главная покупателя и мастера): один запрос — последний отчёт с фото и его первое фото,
 * без загрузки всей сделки (`getDealView`). Права — как у карточки сделки: стороны и оператор; чужая — NOT_FOUND.
 * Отчётов с фото нет — null.
 */
export async function latestReportPhoto(user: CurrentUser, dealId: string): Promise<ReportPhoto | null> {
  await requireVisible(user, dealId);
  const report = await db.progressReport.findFirst({
    where: { dealId, photos: { some: {} } },
    orderBy: { createdAt: "desc" },
    select: { title: true, photos: { orderBy: { sortOrder: "asc" }, take: 1, select: { id: true, provider: true, storageKey: true, previewKey: true } } },
  });
  const photo = report?.photos[0];
  if (!report || !photo) return null;
  return { id: photo.id, src: await previewUrl(photo), reportTitle: report.title };
}

/** Первое фото сдачи (уменьшенная копия). */
export type ReadyPhoto = { id: string; src: string };

/** Обложка сделки после сдачи — готовая мебель, а не фото из цеха: первое фото сдачи. Права — как у `latestReportPhoto`; фото нет — null. */
export async function firstReadyPhoto(user: CurrentUser, dealId: string): Promise<ReadyPhoto | null> {
  await requireVisible(user, dealId);
  const photo = await db.storedFile.findFirst({
    where: { dealId, purpose: "DELIVERY" },
    orderBy: { sortOrder: "asc" },
    select: { id: true, provider: true, storageKey: true, previewKey: true },
  });
  return photo && { id: photo.id, src: await previewUrl(photo) };
}

async function requireVisible(user: CurrentUser, dealId: string): Promise<void> {
  const deal = await db.deal.findUnique({ where: { id: dealId }, select: { clientId: true, executorId: true } });
  if (!deal || !roleIn(user, deal)) fail.notFound(ru.deal.errors.notFound);
}

async function loadView(user: CurrentUser, dealId: string): Promise<Loaded> {
  const deal = await db.deal.findUnique({ where: { id: dealId }, include: viewInclude });
  if (!deal || !roleIn(user, deal)) return fail.notFound(ru.deal.errors.notFound);
  return deal;
}

/** Покупатель отменяет после оплаты, пока деньги в банке и спора нет (возврат — по подтверждению банка). */
const canCancelAfterPay = (status: DealStatus, party: Party | null, ctx: DealContext) =>
  party === "CLIENT" && status === "PAID_HOLD" && !ctx.openDispute && !ctx.money.exitRequested;

/** Что из второстепенных действий доступно смотрящему сейчас (кнопки «Отменить», «Открыть спор», «Ход работ»). */
function availableActions(status: DealStatus, viewer: Party | "OPERATOR", ctx: DealContext) {
  const party = viewer === "OPERATOR" ? null : viewer;
  if (!party) return { cancel: false, openDispute: false, addProgress: false };
  return {
    cancel: checkTransition(status, "CANCELLED", party, ctx) === null || canCancelAfterPay(status, party, ctx),
    openDispute: DISPUTABLE.includes(status) && !ctx.openDispute && !ctx.money.exitRequested,
    addProgress: party === "EXECUTOR" && (status === "IN_PROGRESS" || status === "READY"),
  };
}

/** Контекст переходов для экрана — те же факты, что у сервиса (state.contextOf), без блокировки. */
function viewContext(deal: Loaded, facts: MoneyFacts): DealContext {
  const last = deal.disputes[0];
  return {
    signed: deal.signedAt !== null,
    actSigned: deal.documents.some((d) => d.kind === "ACCEPTANCE_ACT" && d.status === "SIGNED"),
    openDispute: lastDisputeOpen(deal.disputes),
    disputeOutcome: last?.status === "RESOLVED" ? last.outcome : null,
    money: facts,
  };
}

export async function getDealView(user: CurrentUser, dealId: string) {
  const deal = await loadView(user, dealId);
  const viewer = roleIn(user, deal) as Party | "OPERATOR";
  const entries = await ledgerEntries(db, deal.id);
  const facts = moneyFacts(entries);
  const lastDispute = deal.disputes[0] ?? null;
  const contract = docView(deal, "CONTRACT");
  const act = docView(deal, "ACCEPTANCE_ACT");
  const ctx = viewContext(deal, facts);
  const [history, shown] = await Promise.all([scopeHistory(scopeOf(deal.id)), executorDisplayOf(db, deal.executorId)]);
  const next: NextStep = nextStep({
    status: deal.status,
    viewer,
    signed: ctx.signed,
    contractSignedBy: contract ? contract.signedBy : [],
    actSignedBy: act ? act.signedBy : [],
    hold: facts.hold,
    openDispute: ctx.openDispute,
    exitRequested: facts.exitRequested,
    canReview: isEnabled("reviews") && !deal.review,
  });
  return {
    id: deal.id,
    number: deal.number,
    /** Чат сделки привязан к отклику (ADR-003). */
    offerId: deal.offerId,
    /** Заявка сделки: экрану мастера — адрес заказа по правилам заявки (`requests.getIncomingRequest`). */
    requestId: deal.requestId,
    title: deal.title,
    status: deal.status,
    paymentProvider: deal.paymentProvider,
    viewer,
    /** Снимок денег по оферте; подписи строк — ru.payments.estimate[party]. */
    money: {
      priceTiyn: deal.priceTiyn,
      protectionTiyn: deal.protectionTiyn,
      buyerTotalTiyn: deal.buyerTotalTiyn,
      guaranteeTiyn: deal.guaranteeTiyn,
      payoutTiyn: deal.payoutTiyn,
      platformIncomeTiyn: deal.platformIncomeTiyn,
    },
    estimate: partyEstimate(viewer === "EXECUTOR" ? "EXECUTOR" : "CLIENT", deal.priceTiyn),
    /** Первый блок карточки — только из журнала. */
    moneyBlock: projectMoney(entries, deal),
    moneyHistory: moneyHistoryOf(entries) satisfies MoneyHistoryItem[],
    next,
    can: availableActions(deal.status, viewer, ctx),
    dates: {
      createdAt: deal.createdAt,
      signedAt: deal.signedAt,
      paidAt: deal.paidAt,
      startedAt: deal.startedAt,
      readyAt: deal.readyAt,
      acceptedAt: deal.acceptedAt,
      completedAt: deal.completedAt,
      cancelledAt: deal.cancelledAt,
      /** От начала работ; мастер ещё не начал — null. */
      plannedReadyAt: plannedReadyAt(deal),
      /** Гарантия мастера до этой даты — от приёмки; не принята (и раздел по спору) или срок ноль — null. */
      warrantyUntil: warrantyUntil(deal),
    },
    durationDays: deal.durationDays,
    warrantyMonths: deal.warrantyMonths,
    /** Что заказано — из заявки как есть: мебельных полей deal-core не толкует. */
    subject: {
      style: deal.request.style,
      details: deal.request.details as unknown,
      city: deal.request.city,
      typeSlug: deal.request.furnitureType?.slug ?? null,
      roomPhotos: await photoUrls(deal.request.photos),
    },
    /** Свой дизайн-проект покупателя (фото или PDF) без скрытых оператором. */
    design: await designFiles(deal.requestId),
    /** Имя покупателя — только мастеру и под тем же условием, что телефон: оферта заключена. Не указано — null. */
    buyerName: viewer === "EXECUTOR" && deal.signedAt ? deal.client.displayName?.trim() || null : null,
    executorLabel: shown.label,
    executorAddress: shown.address,
    contract,
    act,
    ready: deal.readyAt && {
      at: deal.readyAt,
      photos: await photoUrls(deal.deliveryPhotos),
      /** Мастер отметил место сдачи; `distanceM` при этом null, если у адреса сделки нет точки на карте. */
      marked: deal.readyLat !== null,
      distanceM: deal.readyDistanceM,
      withinRadius: deal.readyWithinRadius,
      accuracyM: deal.readyAccuracyM,
      radiusM: env().READY_GPS_RADIUS_M,
    },
    progressReports: await Promise.all(
      deal.progressReports.map(async (r) => ({ id: r.id, title: r.title, text: r.text, createdAt: r.createdAt, photos: await photoUrls(r.photos) })),
    ),
    dispute: lastDispute && {
      id: lastDispute.id,
      status: lastDispute.status,
      openedBy: openedBy(lastDispute, deal),
      reason: lastDispute.reason,
      description: lastDispute.description,
      clientPosition: lastDispute.clientPosition,
      executorPosition: lastDispute.executorPosition,
      outcome: lastDispute.outcome,
      masterShareTiyn: lastDispute.masterShareTiyn,
      rationale: lastDispute.rationale,
      createdAt: lastDispute.createdAt,
      resolvedAt: lastDispute.resolvedAt,
    },
    review: deal.review && { rating: deal.review.rating, text: deal.review.text, createdAt: deal.review.createdAt },
    history: history.map((h) => ({ id: h.id, action: h.action, actorRole: h.actorRole, createdAt: h.createdAt })),
  };
}

export type DealView = Awaited<ReturnType<typeof getDealView>>;

/**
 * documents → deal-core: данные для оферты, акта приёмки и выписки (в транзакции documents). Без проверки
 * доступа — её делает documents на своём входе. ИИН/БИН и IBAN не расшифровываются: только последние 4 цифры;
 * полные реквизиты для текста оферты documents читает сам по своим правилам.
 */
export async function dealDocumentData(client: Db, dealId: string) {
  const deal = await client.deal.findUnique({
    where: { id: dealId },
    include: {
      client: { select: { id: true, fullName: true, iinLast4: true } },
      executor: { select: { id: true, userId: true, publicNumber: true, legalForm: true, legalName: true, signerFullName: true, binIinLast4: true } },
      request: { select: { city: true, address: true, addressLat: true, addressLng: true } },
      deliveryPhotos: { orderBy: { sortOrder: "asc" }, select: { id: true, provider: true, storageKey: true, contentType: true } },
    },
  });
  if (!deal) return fail.notFound(ru.deal.errors.notFound);
  const entries = await ledgerEntries(client, dealId);
  return {
    deal: { id: deal.id, number: deal.number, title: deal.title, status: deal.status, paymentProvider: deal.paymentProvider, durationDays: deal.durationDays, warrantyMonths: deal.warrantyMonths, createdAt: deal.createdAt, signedAt: deal.signedAt, readyAt: deal.readyAt, acceptedAt: deal.acceptedAt },
    money: { priceTiyn: deal.priceTiyn, protectionTiyn: deal.protectionTiyn, buyerTotalTiyn: deal.buyerTotalTiyn, guaranteeTiyn: deal.guaranteeTiyn, payoutTiyn: deal.payoutTiyn, platformIncomeTiyn: deal.platformIncomeTiyn },
    client: deal.client,
    executor: deal.executor,
    address: deal.request,
    ready: deal.readyAt
      ? { at: deal.readyAt, lat: deal.readyLat, lng: deal.readyLng, accuracyM: deal.readyAccuracyM, distanceM: deal.readyDistanceM, withinRadius: deal.readyWithinRadius, radiusM: env().READY_GPS_RADIUS_M, photos: deal.deliveryPhotos }
      : null,
    /** Для выписки (MONEY_STATEMENT): та же история денег, что на экране. */
    moneyHistory: moneyHistoryOf(entries),
    moneyBlock: projectMoney(entries, deal),
  };
}

export type DealDocumentData = Awaited<ReturnType<typeof dealDocumentData>>;
