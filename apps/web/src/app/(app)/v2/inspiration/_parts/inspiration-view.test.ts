import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { INSPIRATION_STEP, type InspirationDetail, type InspirationTile } from "@/modules/companies";
import { detailView, feedView, wantSimilarHref } from "./inspiration-view";

const t = ru.companies.inspiration;

const tile = (patch: Partial<InspirationTile> = {}): InspirationTile => ({
  id: "w1",
  title: "Светлая кухня",
  cover: { id: "p1", src: "/api/files/p1", thumb: "/api/files/p1?thumb", alt: "Фото" },
  furnitureType: { slug: "kitchen", name: "Кухня" },
  style: { key: "loft", name: "Лофт" },
  place: "Астана",
  featured: false,
  doneOnPlatform: false,
  executorLabel: "Исполнитель №7",
  ...patch,
});

const FACETS = { types: [{ slug: "kitchen", name: "Кухня" }] };

describe("лента «Вдохновения»", () => {
  it("карточка ведёт на работу v2; тип, стиль и место — строкой, пометки — к подписи исполнителя", () => {
    const view = feedView({ items: [tile({ featured: true, doneOnPlatform: true })], hasMore: false }, FACETS, { limit: INSPIRATION_STEP });
    expect(view.tiles).toEqual([
      {
        id: "w1",
        href: "/v2/inspiration/w1",
        title: "Светлая кухня",
        meta: "Кухня, лофт · Астана",
        byline: `Исполнитель №7 · ${t.featured} · ${t.doneOnPlatform}`,
        photo: { src: "/api/files/p1?thumb", alt: "Фото" },
      },
    ]);
    expect(view.media).toBe("slot");
    expect(view.shown).toBe(t.shownOf(1));
    expect(view.empty).toBeNull();
    expect(view.moreHref).toBeNull();
  });

  it("без места и фото — только тип и стиль, компактные карточки", () => {
    const view = feedView({ items: [tile({ place: null, cover: null })], hasMore: false }, FACETS, { limit: INSPIRATION_STEP });
    expect(view.tiles[0].meta).toBe("Кухня, лофт");
    expect(view.tiles[0].photo).toBeUndefined();
    expect(view.media).toBe("none");
  });

  it("чипы: смена фильтра — снова первая порция; выбранный активен; адреса v2", () => {
    const view = feedView({ items: [tile()], hasMore: true }, FACETS, { type: "kitchen", style: "loft", limit: INSPIRATION_STEP * 2 });
    expect(view.typeChips[0]).toEqual({ href: "/v2/inspiration?style=loft", label: t.filters.all, active: false });
    expect(view.typeChips[1]).toEqual({ href: "/v2/inspiration?type=kitchen&style=loft", label: "Кухня", active: true });
    expect(view.styleChips[0]).toEqual({ href: "/v2/inspiration?type=kitchen", label: t.filters.all, active: false });
    expect(view.styleChips.filter((c) => c.active).map((c) => c.href)).toEqual(["/v2/inspiration?type=kitchen&style=loft"]);
    expect(view.moreHref).toBe(`/v2/inspiration?type=kitchen&style=loft&n=${INSPIRATION_STEP * 3}`);
  });

  it("неизвестный тип в адресе не выбирает чип — активен «Все»", () => {
    const view = feedView({ items: [], hasMore: false }, FACETS, { type: "nope", limit: INSPIRATION_STEP });
    expect(view.typeChips.filter((c) => c.active).map((c) => c.label)).toEqual([t.filters.all]);
  });

  it("пусто без фильтра — «Оставить заявку» без сброса; с фильтром — и «Сбросить фильтры»", () => {
    const none = feedView({ items: [], hasMore: false }, FACETS, { limit: INSPIRATION_STEP });
    expect(none.empty).toEqual({ title: t.empty.title, body: t.empty.text, action: { href: "/v2/requests/new", label: t.empty.action }, reset: null });
    const filtered = feedView({ items: [], hasMore: false }, FACETS, { style: "loft", limit: INSPIRATION_STEP });
    expect(filtered.empty?.reset).toEqual({ href: "/v2/inspiration", label: t.filters.reset });
  });
});

const item = (patch: Partial<InspirationDetail> = {}): InspirationDetail => ({
  id: "w 1",
  title: "Светлая кухня",
  description: "Первый абзац.\n\nВторой абзац.",
  furnitureType: { slug: "kitchen", name: "Кухня" },
  style: { key: "loft", name: "Лофт" },
  priceFrom: 1_200_000,
  place: "Астана",
  featured: false,
  doneOnPlatform: false,
  reviewId: null,
  photos: [
    { id: "a", src: "/api/files/a", alt: "Фото 1" },
    { id: "b", src: null, alt: "Фото 2" },
  ],
  executor: { id: "e1", publicNumber: 7, label: "Исполнитель №7", segment: "COMFORT", ratingAvg: 4.8, reviewsCount: 3 },
  review: null,
  own: false,
  canLike: true,
  canFeature: false,
  ...patch,
});

describe("открытая работа «Вдохновения»", () => {
  it("«Хочу похожее» — мастер заявки v2 с параметром like (закодирован)", () => {
    expect(wantSimilarHref("w 1")).toBe("/v2/requests/new?like=w%201");
    const view = detailView(item(), true);
    expect(view.like).toEqual({ href: "/v2/requests/new?like=w%201", label: t.detail.wantSimilar, hint: t.detail.wantSimilarHint });
    expect(detailView(item(), false).like?.hint).toBe(t.detail.guestHint);
  });

  it("факты, цена в тиынах, фото только с адресом, абзацы описания, исполнитель — ссылка на профиль v2", () => {
    const view = detailView(item(), true);
    expect(view.facts).toEqual([
      { label: t.detail.type, value: "Кухня" },
      { label: t.detail.style, value: "Лофт" },
      { label: t.detail.place, value: "Астана" },
      { label: t.detail.priceFrom, value: "", priceTiyn: 120_000_000n },
    ]);
    expect(view.photos).toEqual([{ src: "/api/files/a", alt: "Фото 1", caption: "Светлая кухня" }]);
    expect(view.description).toEqual(["Первый абзац.", "Второй абзац."]);
    expect(view.executor).toEqual({
      label: "Исполнитель №7",
      href: "/v2/executors/7",
      rating: { value: 4.8, count: 3 },
      segment: ru.app.guest.executor.segments.COMFORT,
    });
    expect(view.marks).toEqual([]);
    expect(view.own).toBeNull();
    expect(view.feature).toBeNull();
  });

  it("без места и цены (ноль — «не указана») строк нет; без отзывов — рейтинга нет", () => {
    const view = detailView(item({ place: null, priceFrom: 0, executor: { ...item().executor, reviewsCount: 0, segment: null } }), true);
    expect(view.facts.map((f) => f.label)).toEqual([t.detail.type, t.detail.style]);
    expect(view.executor.rating).toEqual({ value: null, count: 0 });
    expect(view.executor.segment).toBeNull();
  });

  it("пометки, отзыв, своя работа", () => {
    const view = detailView(item({ featured: true, doneOnPlatform: true, review: { id: "r", rating: 5, text: "Отлично" }, own: true, canLike: false }), true);
    expect(view.marks).toEqual([
      { text: t.featured, tone: "neutral" },
      { text: t.doneOnPlatform, tone: "accent" },
    ]);
    expect(view.review).toEqual({ ratingLabel: t.detail.reviewRating(5), text: "Отлично" });
    expect(view.own).toBe(t.detail.own);
    expect(view.like).toBeNull();
  });

  it("оператор: подборка — главная кнопка, только если «Хочу похожее» нет и работа не в подборке", () => {
    expect(detailView(item({ canLike: false, canFeature: true }), true).feature).toEqual({ itemId: "w 1", featured: false, primary: true });
    expect(detailView(item({ canLike: false, canFeature: true, featured: true }), true).feature?.primary).toBe(false);
    expect(detailView(item({ canLike: true, canFeature: true }), true).feature?.primary).toBe(false);
  });
});
