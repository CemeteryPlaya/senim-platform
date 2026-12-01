import { ru } from "@/i18n/ru";
import { INSPIRATION_STEP, inspirationHref, type InspirationDetail, type InspirationFilter, type InspirationTile } from "@/modules/companies";
import { STYLES, type StyleKey } from "@/verticals/furniture";
import { to } from "../../../_shell/paths";
import { toTiyn } from "../../_parts/work-card";

const t = ru.companies.inspiration;
const d = t.detail;

type Chip = { href: string; label: string; active: boolean };

/** Карточка ленты: всё, что берёт `WorkCard`, и адрес открытой работы v2. */
export type TileView = {
  id: string;
  href: string;
  title: string;
  /** «Кухня, лофт · Астана»: тип и стиль (как в v1), место — если работа его показывает. */
  meta: string;
  /** Подпись исполнителя по режиму показа и пометки «Подборка …», «Выполнено на …». */
  byline: string;
  photo?: { src: string; alt: string };
};

export type FeedView = {
  typeChips: Chip[];
  styleChips: Chip[];
  tiles: TileView[];
  /** `slot` — хотя бы у одной работы есть фото (у остальных ровная заглушка), иначе компактные карточки. */
  media: "none" | "slot";
  /** «Показано работ: N» под лентой. */
  shown: string;
  /** «Показать ещё» — та же лента на порцию больше; больше нет — null. */
  moreHref: string | null;
  /**
   * Пусто: обучающий экран с одним главным действием «Оставить заявку»; при выбранном фильтре — тихая ссылка «Сбросить
   * фильтры». Есть работы — null.
   */
  empty: { title: string; body: string; action: { href: string; label: string }; reset: { href: string; label: string } | null } | null;
};

export type InspirationResult = { items: InspirationTile[]; hasMore: boolean };
export type InspirationFacets = { types: { slug: string; name: string }[] };

const feedHref = (filter: InspirationFilter): string => to(inspirationHref(filter));

function tileView(tile: InspirationTile): TileView {
  const marks = [tile.featured ? t.featured : null, tile.doneOnPlatform ? t.doneOnPlatform : null];
  const photo = tile.cover?.src ? { src: tile.cover.thumb ?? tile.cover.src, alt: tile.cover.alt } : null;
  return {
    id: tile.id,
    href: to(`/inspiration/${encodeURIComponent(tile.id)}`),
    title: tile.title,
    meta: [`${tile.furnitureType.name}, ${tile.style.name.toLowerCase()}`, tile.place].filter(Boolean).join(" · "),
    byline: [tile.executorLabel, ...marks].filter(Boolean).join(" · "),
    ...(photo ? { photo } : {}),
  };
}

/**
 * Лента «Вдохновения» (v1 `/inspiration`): чипы «Что ищем» и «Стиль» — ссылки в адресе (сменили фильтр — снова первая
 * порция), карточки работ, «Показать ещё» и пустое состояние. Чистая функция, без ввода-вывода.
 */
export function feedView(result: InspirationResult, facets: InspirationFacets, filter: InspirationFilter): FeedView {
  const chipHref = (patch: Partial<InspirationFilter>) => feedHref({ ...filter, ...patch, limit: INSPIRATION_STEP });
  // Тип, которого нет среди фасетов (выключен или выдуман в адресе), не выбирает ни один чип: активен «Все».
  const activeType = facets.types.some((type) => type.slug === filter.type) ? filter.type : undefined;
  const typeChips: Chip[] = [
    { href: chipHref({ type: undefined }), label: t.filters.all, active: !activeType },
    ...facets.types.map((type) => ({ href: chipHref({ type: type.slug }), label: type.name, active: activeType === type.slug })),
  ];
  const styles = Object.entries(STYLES) as [StyleKey, (typeof STYLES)[StyleKey]][];
  const styleChips: Chip[] = [
    { href: chipHref({ style: undefined }), label: t.filters.all, active: !filter.style },
    ...styles.map(([key, style]) => ({ href: chipHref({ style: key }), label: style.name, active: filter.style === key })),
  ];
  const tiles = result.items.map(tileView);
  const filtered = Boolean(filter.type || filter.style);
  return {
    typeChips,
    styleChips,
    tiles,
    media: tiles.some((tile) => tile.photo) ? "slot" : "none",
    shown: t.shownOf(tiles.length),
    moreHref: result.hasMore && tiles.length > 0 ? feedHref({ ...filter, limit: filter.limit + INSPIRATION_STEP }) : null,
    empty:
      tiles.length > 0
        ? null
        : {
            title: t.empty.title,
            body: t.empty.text,
            action: { href: to("/requests/new"), label: t.empty.action },
            reset: filtered ? { href: to("/inspiration"), label: t.filters.reset } : null,
          },
  };
}

/** Адрес «Хочу похожее»: мастер заявки v2 с этой работой (`like`; гостя мастер заявки ведёт на вход и обратно). */
export const wantSimilarHref = (itemId: string): string => to(`/requests/new?like=${encodeURIComponent(itemId)}`);

export type DetailView = {
  title: string;
  /** Пометки над фото: подборка площадки (нейтральная) и работа из сделки на площадке (завершённая сделка — accent). */
  marks: { text: string; tone: "neutral" | "accent" }[];
  photos: { src: string; alt: string; caption: string }[];
  /** «Что это», «Стиль», «Где делали», «Цена от» (тиыны); пустое — строки нет. */
  facts: { label: string; value: string; priceTiyn?: bigint }[];
  description: string[];
  executor: { label: string; href: string; rating: { value: number | null; count: number }; segment: string | null };
  review: { ratingLabel: string; text: string } | null;
  /** «Хочу похожее» — единственное главное действие покупателя и гостя; своя работа или оператор — null. */
  like: { href: string; label: string; hint: string } | null;
  /** «Это ваша работа…» у своей работы; иначе null. */
  own: string | null;
  /** Оператор ведёт подборку: кнопка «В подборку» / «Убрать из подборки» (главная, если «Хочу похожее» на экране нет и работа не в подборке). */
  feature: { itemId: string; featured: boolean; primary: boolean } | null;
};

/**
 * Открытая работа «Вдохновения» (v1 `/inspiration/[id]`): фото, факты, описание, исполнитель (подпись по режиму показа,
 * ADR-006 — как отдал модуль), отзыв и одно главное действие. Чистая функция.
 */
export function detailView(item: InspirationDetail, signedIn: boolean): DetailView {
  const photos = item.photos.flatMap((p) => (p.src ? [{ src: p.src, alt: p.alt, caption: item.title }] : []));
  const facts: DetailView["facts"] = [
    { label: d.type, value: item.furnitureType.name },
    { label: d.style, value: item.style.name },
    ...(item.place ? [{ label: d.place, value: item.place }] : []),
    // Ноль — «цена не указана», а не «бесплатно».
    ...(item.priceFrom !== null && item.priceFrom > 0 ? [{ label: d.priceFrom, value: "", priceTiyn: toTiyn(item.priceFrom) }] : []),
  ];
  const { executor } = item;
  return {
    title: item.title,
    marks: [
      ...(item.featured ? [{ text: t.featured, tone: "neutral" as const }] : []),
      ...(item.doneOnPlatform ? [{ text: t.doneOnPlatform, tone: "accent" as const }] : []),
    ],
    photos,
    facts,
    description: item.description
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean),
    executor: {
      label: executor.label,
      href: to(`/executors/${executor.publicNumber}`),
      rating: { value: executor.reviewsCount > 0 ? executor.ratingAvg : null, count: executor.reviewsCount },
      segment: executor.segment ? ru.app.guest.executor.segments[executor.segment] : null,
    },
    review: item.review ? { ratingLabel: d.reviewRating(item.review.rating), text: item.review.text } : null,
    like: item.canLike ? { href: wantSimilarHref(item.id), label: d.wantSimilar, hint: signedIn ? d.wantSimilarHint : d.guestHint } : null,
    own: item.own ? d.own : null,
    feature: item.canFeature ? { itemId: item.id, featured: item.featured, primary: !item.canLike && !item.featured } : null,
  };
}
