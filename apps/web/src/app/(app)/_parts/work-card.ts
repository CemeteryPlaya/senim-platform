import type { PortfolioCard } from "@/modules/companies";
import type { Device } from "@/platform/device";

/** То, что `WorkCard` берёт из работы портфолио (без адреса: его задаёт экран). */
export type WorkCardView = {
  id: string;
  title: string;
  /**
   * Место работы — только то, что карточка отдаёт публично; нет места — пусто (строки нет). Тип мебели не повторяем: его
   * называет заголовок работы или выбранный фильтр каталога.
   */
  meta: string;
  /** Тиыны. Нет цены — поля нет. */
  priceFrom?: bigint;
  /** Фото обложки; нет снимка — заглушка. */
  photo?: { src: string; alt: string };
};

/** Цена в модуле — целые тенге; в интерфейсе деньги — тиыны. */
export const toTiyn = (tenge: number): bigint => BigInt(Math.round(tenge)) * 100n;

/** Чистое отображение работы портфолио в данные карточки: каталог и профиль мастера показывают её одинаково. */
export function workCardView(card: PortfolioCard): WorkCardView {
  const cover = card.photos.find((p) => p.src !== null);
  // Карточка — уменьшенная копия (thumb), если она есть; исходник — для галереи на весь экран.
  return {
    id: card.id,
    title: card.title,
    meta: card.place ?? "",
    // Ноль — «цена не указана», а не «бесплатно».
    ...(card.priceFrom !== null && card.priceFrom > 0 ? { priceFrom: toTiyn(card.priceFrom) } : {}),
    ...(cover?.src ? { photo: { src: cover.thumb ?? cover.src, alt: cover.alt } } : {}),
  };
}

/**
 * Область изображения у всех карточек списка: если хотя бы у одной работы есть настоящее фото — у всех `slot`
 * (карточки одной высоты, без фото — заглушка), иначе `none` (компактные текстовые карточки).
 */
export function cardsMedia(cards: readonly Pick<WorkCardView, "photo">[]): "none" | "slot" {
  return cards.some((card) => card.photo) ? "slot" : "none";
}

/**
 * Область изображения одной карточки списка: на компьютере — общая для списка (`cardsMedia`: карточки ряда одной
 * высоты), на телефоне — только у карточки с фото: карточки идут столбиком, одна высота не нужна, а пустая рамка лишняя.
 */
export function cardMedia(list: "none" | "slot", card: Pick<WorkCardView, "photo">, device: Device): "none" | "slot" {
  if (device === "desktop") return list;
  return card.photo ? list : "none";
}

/**
 * Карточка с фото стоит на первом экране списка — её фото грузится сразу: на компьютере видны два ряда по три, на телефоне
 * целиком — одна карточка.
 */
export const onFirstScreen = (index: number, device: Device): boolean => index < (device === "desktop" ? 6 : 1);

/** Снимок работы для галереи на весь экран: подпись — название работы. */
export type WorkPhoto = { src: string; alt: string; caption: string };

/** Верхняя граница снимков в галерее профиля: больше экран не листают, а страница тяжелеет. */
const GALLERY_LIMIT = 24;

const hasSrc = (p: PortfolioCard["photos"][number]): p is { id: string; src: string; alt: string } => p.src !== null;

/**
 * Снимки всех работ мастера для мозаики и галереи: сначала обложка каждой работы (в порядке портфолио — первые три
 * видны плитками, и это три разные работы), затем остальные снимки работ. Только фото, у которых есть адрес.
 */
export function workGallery(cards: readonly PortfolioCard[]): WorkPhoto[] {
  const covers: WorkPhoto[] = [];
  const rest: WorkPhoto[] = [];
  for (const card of cards) {
    const photos = card.photos.filter(hasSrc);
    photos.forEach((p, i) => (i === 0 ? covers : rest).push({ src: p.src, alt: p.alt, caption: card.title }));
  }
  return [...covers, ...rest].slice(0, GALLERY_LIMIT);
}
