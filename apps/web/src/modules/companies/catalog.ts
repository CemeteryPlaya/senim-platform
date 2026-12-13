import "server-only";
import { ru } from "@/i18n/ru";
import { db, type Db, type Prisma } from "@/platform/db";
import { PUBLIC_EXECUTOR_SELECT, toPublicView } from "./anonymity";
import { priceRange, type CatalogFilter } from "./catalog-filter";
import type { ExecutorIdentityMode } from "./display";
import { publicHighlights } from "./highlights";
import { getExecutorIdentityMode } from "./identity-mode";
import { maskPublicText, type ExecutorNameSource } from "./mask";
import { DEAL_PHOTOS, itemFiles, OWN_PHOTOS, toPhotoViews } from "./photos";
import { styleView } from "./portfolio";
import { placeOf } from "./showcase-place";
import type { PortfolioCard, PublicExecutorPage, PublicExecutorView, PublicReview } from "./types";

/**
 * Публичная часть: каталог работ, страница исполнителя, отзывы, работа для «Хочу похожее».
 * Видно только опубликованное у подтверждённых и не заблокированных исполнителей, по включённым типам мебели.
 * Исполнитель везде — через toPublicView (без телефона и ИИН/БИН; наименование — по режиму №6).
 */
export const CATALOG_PAGE_SIZE = 12;
const PUBLIC_PAGE_PORTFOLIO_LIMIT = 24;
const REVIEWS_LIMIT = 20;

export const VISIBLE_EXECUTOR = { status: "APPROVED", user: { blockedAt: null } } satisfies Prisma.ExecutorProfileWhereInput;
/**
 * Работа из сделки (dealId) — только если покупатель сделки разрешил показать фото сдачи (DealShowcase.photos, спека
 * 2026-11-17, 3.5; прежнее согласие Deal.portfolioConsentAt перенесено туда миграцией): без этого — черновик исполнителя.
 * Единственное правило видимости: каталог, страница исполнителя, «Вдохновение» и «Хочу похожее» берут его отсюда.
 */
export const VISIBLE_ITEM = {
  published: true,
  executor: VISIBLE_EXECUTOR,
  furnitureType: { active: true },
  OR: [{ dealId: null }, { deal: { showcase: { photos: true } } }],
} satisfies Prisma.PortfolioItemWhereInput;

/** Поля для маски имени мастера в текстах: только для maskPublicText, в публичные представления не попадают. */
export const NAME_MASK_SELECT = { legalForm: true, legalName: true, signerFullName: true, user: { select: { fullName: true, displayName: true } } } as const satisfies Prisma.ExecutorProfileSelect;

/**
 * Выбор покупателя сделки для работы из неё: стоимость и показ места (DealShowcase), место — город заявки.
 * Район, ЖК и Request.address (улица и дом) не выбираются: публично их нет ни при каком выборе (ADR-016).
 */
export const DEAL_CHOICE_SELECT = {
  showcase: { select: { price: true, address: true } },
  request: { select: { city: true } },
} satisfies Prisma.DealSelect;

type DealChoiceRow = Prisma.DealGetPayload<{ select: typeof DEAL_CHOICE_SELECT }>;

/**
 * Место работы публично. Работа вне площадки — текст мастера; работа из сделки — не текст мастера, а город заявки, если
 * покупатель разрешил показать место (то же правило, что «Сделки на площадке» на странице мастера), через маску текста.
 * Нет выбора — закрытый вид (null).
 */
export function publicPlaceOf(row: { place: string; dealId: string | null; deal: DealChoiceRow | null }, executor: ExecutorNameSource): string | null {
  if (row.dealId === null) return row.place;
  const place = row.deal?.showcase ? placeOf(row.deal.request, row.deal.showcase.address) : null;
  return place === null ? null : maskPublicText(place, executor).text;
}

/** Цена «от» публично: у работы из сделки — только если покупатель разрешил показать стоимость. */
function publicPriceOf(row: { priceFrom: number | null; dealId: string | null; deal: DealChoiceRow | null }): number | null {
  if (row.dealId === null) return row.priceFrom;
  return row.deal?.showcase?.price === true ? row.priceFrom : null;
}

/** Фильтр по цене не должен раскрывать скрытую покупателем стоимость: работа из сделки — только с «стоимость: да». */
const PRICE_SHOWN = { OR: [{ dealId: null }, { deal: { showcase: { price: true } } }] } satisfies Prisma.PortfolioItemWhereInput;

export const CARD_SELECT = {
  id: true,
  title: true,
  description: true,
  style: true,
  priceFrom: true,
  place: true,
  featured: true,
  dealId: true,
  executorId: true,
  furnitureTypeId: true,
  furnitureType: { select: { slug: true, name: true } },
  photos: OWN_PHOTOS,
  dealPhotos: DEAL_PHOTOS,
  deal: { select: { review: { select: { id: true, rating: true, text: true } }, ...DEAL_CHOICE_SELECT } },
  executor: { select: { ...PUBLIC_EXECUTOR_SELECT, ...NAME_MASK_SELECT } },
} satisfies Prisma.PortfolioItemSelect;

export type CardRow = Prisma.PortfolioItemGetPayload<{ select: typeof CARD_SELECT }>;

export async function toCard(row: CardRow, mode: ExecutorIdentityMode): Promise<PortfolioCard> {
  const view = toPublicView(row.executor, mode);
  const title = maskPublicText(row.title, row.executor).text;
  return {
    id: row.id,
    title,
    description: maskPublicText(row.description, row.executor).text,
    furnitureType: row.furnitureType,
    style: styleView(row.style),
    priceFrom: publicPriceOf(row),
    place: publicPlaceOf(row, row.executor),
    featured: row.featured,
    doneOnPlatform: row.dealId !== null,
    reviewId: row.deal?.review?.id ?? null,
    photos: await toPhotoViews(itemFiles(row), (n) => ru.companies.photoAlt(title, n)),
    executor: { id: view.id, publicNumber: view.publicNumber, label: view.label, segment: view.segment, ratingAvg: view.ratingAvg, reviewsCount: view.reviewsCount },
  };
}

const ORDER = [{ createdAt: "desc" }, { id: "desc" }] satisfies Prisma.PortfolioItemOrderByWithRelationInput[];

export async function listCatalog(filter: CatalogFilter): Promise<{ items: PortfolioCard[]; total: number; page: number; pageCount: number }> {
  const where: Prisma.PortfolioItemWhereInput = {
    ...VISIBLE_ITEM,
    style: filter.style,
    priceFrom: filter.price ? priceRange(filter.price) : undefined,
    furnitureType: { active: true, slug: filter.type },
    executor: { ...VISIBLE_EXECUTOR, segment: filter.segment },
    ...(filter.price ? { AND: [PRICE_SHOWN] } : {}),
  };
  const [total, rows, mode] = await Promise.all([
    db.portfolioItem.count({ where }),
    db.portfolioItem.findMany({ where, orderBy: ORDER, skip: (filter.page - 1) * CATALOG_PAGE_SIZE, take: CATALOG_PAGE_SIZE, select: CARD_SELECT }),
    getExecutorIdentityMode(),
  ]);
  return { items: await Promise.all(rows.map((row) => toCard(row, mode))), total, page: filter.page, pageCount: Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE)) };
}

/**
 * Опубликованные работы исполнителя — для миниатюр в карточке отклика и страницы v1. `offPlatformOnly` — только работы
 * без сделки («Работы вне площадки» страницы v2).
 */
export async function listPublicPortfolio(executorId: string, limit = PUBLIC_PAGE_PORTFOLIO_LIMIT, opts: { offPlatformOnly?: boolean } = {}): Promise<PortfolioCard[]> {
  const where: Prisma.PortfolioItemWhereInput = { ...VISIBLE_ITEM, executorId, ...(opts.offPlatformOnly ? { dealId: null } : {}) };
  const [rows, mode] = await Promise.all([db.portfolioItem.findMany({ where, orderBy: ORDER, take: limit, select: CARD_SELECT }), getExecutorIdentityMode()]);
  return Promise.all(rows.map((row) => toCard(row, mode)));
}

/** Отзывы об исполнителе: оценка, текст без контактов, дата. Автор не показывается. Страница v1 и карточка отклика. */
export async function listExecutorReviews(executorId: string, limit = REVIEWS_LIMIT): Promise<PublicReview[]> {
  const [rows, profile] = await Promise.all([
    db.review.findMany({
      where: { executorId },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: { id: true, rating: true, text: true, createdAt: true },
    }),
    db.executorProfile.findUnique({ where: { id: executorId }, select: NAME_MASK_SELECT }),
  ]);
  // Как «О себе»: контакты, наименование и слова ФИО мастера из текста отзыва убираются в любом режиме показа имени.
  return rows.map((r) => ({ ...r, text: profile ? maskPublicText(r.text, profile).text : r.text }));
}

/**
 * Публичная страница /executors/[publicNumber]: представление, «О себе», «Лучшие работы» и «Работы вне площадки».
 * null — исполнителя нет или он не подтверждён.
 */
export async function getPublicExecutorPage(publicNumber: number): Promise<PublicExecutorPage | null> {
  const row = await db.executorProfile.findFirst({
    where: { publicNumber, ...VISIBLE_EXECUTOR },
    select: { ...PUBLIC_EXECUTOR_SELECT, ...NAME_MASK_SELECT, about: true },
  });
  if (!row) return null;
  const { about, legalForm, signerFullName, user, ...publicRow } = row;
  const [offPlatform, highlights, mode] = await Promise.all([
    listPublicPortfolio(row.id, PUBLIC_PAGE_PORTFOLIO_LIMIT, { offPlatformOnly: true }),
    publicHighlights(row.id),
    getExecutorIdentityMode(),
  ]);
  // «О себе» сохраняется уже очищенным, но данные сида и старые записи могли обойти форму — чистим и при показе.
  const cleanAbout = maskPublicText(about, { legalForm, legalName: row.legalName, signerFullName, user }).text;
  return { view: toPublicView(publicRow, mode), about: cleanAbout, highlights, offPlatform };
}

export type PortfolioForRequest = PortfolioCard & { furnitureTypeId: string; executor: PublicExecutorView };

/**
 * Для мастера заявки (marketplace): /requests/new?like=<portfolioItemId> — прямая заявка исполнителю этой работы.
 * null — работы нет, она снята с публикации или исполнитель не подтверждён.
 */
export async function getPortfolioForRequest(portfolioItemId: string): Promise<PortfolioForRequest | null> {
  const [row, mode] = await Promise.all([
    db.portfolioItem.findFirst({ where: { id: portfolioItemId, ...VISIBLE_ITEM }, select: CARD_SELECT }),
    getExecutorIdentityMode(),
  ]);
  if (!row) return null;
  return { ...(await toCard(row, mode)), furnitureTypeId: row.furnitureTypeId, executor: toPublicView(row.executor, mode) };
}

/**
 * Работа для «Хочу похожее» по тому же правилу видимости, что и каталог (опубликована, исполнитель
 * подтверждён и не заблокирован, тип мебели включён). client — транзакция вызывающего или db.
 * executorId — только для серверной записи заявки; на экран идёт executor (номер и сегмент).
 * viewerId — кто заказывает: своя работа (тот же человек в роли исполнителя, ADR-004) не найдётся —
 * самосделка запрещена.
 */
export async function findLikeablePortfolioItem(client: Db, portfolioItemId: string, viewerId: string) {
  return client.portfolioItem.findFirst({
    where: { id: portfolioItemId, ...VISIBLE_ITEM, AND: [{ executor: { userId: { not: viewerId } } }] },
    select: { id: true, title: true, style: true, furnitureTypeId: true, executorId: true, executor: { select: { publicNumber: true, segment: true } } },
  });
}

/**
 * Мастер для прямой заявки по публичному номеру (`/requests/new?executor=<номер>`, профиль мастера): то же правило
 * видимости исполнителя, что у «Хочу похожее» (подтверждён и не заблокирован), только без работы. viewerId — кто
 * заказывает: себя (тот же человек в роли исполнителя, ADR-004) не найти — самосделка запрещена.
 */
export async function findAddressableExecutor(client: Db, publicNumber: number, viewerId: string) {
  return client.executorProfile.findFirst({
    where: { publicNumber, ...VISIBLE_EXECUTOR, userId: { not: viewerId } },
    select: { id: true, publicNumber: true, segment: true },
  });
}

export async function getCatalogFacets(): Promise<{ types: { slug: string; name: string }[] }> {
  const types = await db.furnitureType.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { slug: true, name: true } });
  return { types };
}
