import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import type { ExecutorListItem } from "@/modules/companies";
import { executorsListView, invitable, parseExecutorsSearch, type ExecutorsSearch, type InviteContext } from "./list-view";

const t = ru.app.guest.executors;

const item = (over: Partial<ExecutorListItem> = {}): ExecutorListItem => ({
  publicNumber: 7,
  label: "Исполнитель №7",
  segment: "COMFORT",
  city: "Астана",
  ratingAvg: 4.8,
  reviewsCount: 12,
  stats: { deals: 15, ended: 13, successful: 12, successRate: 92 },
  cover: { src: "/api/files/portfolio/a.jpg?sig=1", alt: "Кухня, фото 1" },
  ...over,
});

const search = (over: Partial<ExecutorsSearch> = {}): ExecutorsSearch => ({ page: 1, requestId: null, offerId: null, ...over });
const forRequest: InviteContext = { requestId: "r1", number: 42, segment: "COMFORT", city: "Астана" };

describe("адрес списка мастеров", () => {
  it.each([
    [{}, {}],
    [{ page: "3" }, { page: 3 }],
    [{ page: "0" }, {}],
    [{ page: "abc" }, {}],
    [{ page: ["2", "5"] }, { page: 2 }],
    [{ request: "cmabc123" }, { requestId: "cmabc123" }],
    [{ request: "../x" }, {}],
    [{ request: "a".repeat(65) }, {}],
    [{ request: "r1", offer: "o1" }, { requestId: "r1", offerId: "o1" }],
    [{ request: "r1", offer: "https://evil.example" }, { requestId: "r1" }],
  ])("%j", (params, expected) => {
    expect(parseExecutorsSearch(params)).toEqual({ page: 1, requestId: null, offerId: null, ...expected });
  });
});

describe("заявка, для которой открыт список", () => {
  it("только открытая, на всех мастеров и путём ТЗ", () => {
    expect(invitable({ status: "OPEN", mode: "TENDER", path: "TZ" })).toBe(true);
    expect(invitable({ status: "OPEN", mode: "DIRECT", path: "TZ" })).toBe(false);
    expect(invitable({ status: "OPEN", mode: "TENDER", path: "EXECUTOR_MEASURE" })).toBe(false);
    for (const status of ["DRAFT", "PLATFORM_MEASURING", "OFFER_CHOSEN", "MEASURING", "CONTRACTING", "CLOSED", "CANCELLED"] as const) {
      expect(invitable({ status, mode: "TENDER", path: "TZ" })).toBe(false);
    }
  });
});

describe("вид списка мастеров", () => {
  it("карточка: ссылка на профиль, метка, город, уровень и оценка, завершённые сделки и их доля, фото", () => {
    const view = executorsListView({ items: [item()], total: 1 }, search(), null);
    expect(view.state).toBe("results");
    expect(view.cards).toEqual([
      {
        key: "7",
        href: "/executors/7",
        title: "Исполнитель №7",
        meta: "Астана · Комфорт · Оценка 4,8 · 12 отзывов",
        byline: "Завершено сделок: 12 из 13 · 92%",
        photo: { src: "/api/files/portfolio/a.jpg?sig=1", alt: "Кухня, фото 1" },
      },
    ]);
    expect(view.media).toBe("slot");
    expect(view.empty).toBeNull();
  });

  it("без отзывов, без уровня, без оконченных сделок", () => {
    const view = executorsListView(
      { items: [item({ segment: null, city: " ", reviewsCount: 0, ratingAvg: 0, stats: { deals: 2, ended: 0, successful: 0, successRate: null }, cover: null })], total: 1 },
      search(),
      null,
    );
    // «Пока без отзывов» не пишем: пустое не показываем; без города и уровня строка под меткой пуста.
    expect(view.cards[0]).toMatchObject({ meta: "", byline: "Завершено сделок: 0" });
    expect(JSON.stringify(view.cards[0])).not.toContain("без отзывов");
    expect(view.cards[0]).not.toHaveProperty("photo");
    expect(view.media).toBe("none");
  });

  it("с заявкой ссылка на профиль несёт ?request= (профиль приглашает к этому заказу)", () => {
    const view = executorsListView({ items: [item()], total: 1 }, search({ requestId: "r1" }), forRequest);
    expect(view.cards[0]?.href).toBe("/executors/7?request=r1");
  });

  it("пагинация: страниц по total, адрес страницы сохраняет заявку", () => {
    const view = executorsListView({ items: [item()], total: 25 }, search({ page: 2, requestId: "r1" }), forRequest);
    expect(view.pageCount).toBe(3);
    expect(view.page).toBe(2);
    expect(view.hrefFor(1)).toBe("/executors?request=r1");
    expect(view.hrefFor(3)).toBe("/executors?page=3&request=r1");
  });

  it("с заявкой: подзаголовок с номером и «Назад» к заявке; приглашение — флаг для следующего шага", () => {
    const view = executorsListView({ items: [item()], total: 1 }, search({ requestId: "r1" }), forRequest);
    expect(view.lead).toBe("Для заявки №42");
    expect(view.back).toEqual({ href: "/requests/r1", label: t.backToRequest });
    expect(view.invite).toEqual(forRequest);
  });

  it("с заявкой: из её города мастеров нет — строка над списком; есть или городом не спрашивали — строки нет", () => {
    const list = { items: [item()], total: 1 };
    const at = { ...forRequest, city: "Караганда" };
    expect(executorsListView({ ...list, fromCity: false }, search({ requestId: "r1" }), at).note).toBe(t.nobodyFromCity("Караганда"));
    expect(executorsListView({ ...list, fromCity: true }, search({ requestId: "r1" }), at).note).toBeNull();
    expect(executorsListView(list, search(), null).note).toBeNull();
    expect(executorsListView({ items: [], total: 0, fromCity: false }, search({ requestId: "r1" }), at).note).toBeNull();
    expect(t.nobodyFromCity("Караганда")).toBe("Караганда: мастеров нужного уровня здесь пока нет. Ниже — мастера из других городов, они могут отказаться.");
  });

  it("заявка в адресе, но не подошла (чужая, не открыта) — обычный список; ссылки страниц без неё", () => {
    const view = executorsListView({ items: [item()], total: 25 }, search({ requestId: "foreign" }), null);
    expect(view.lead).toBeNull();
    expect(view.back).toBeNull();
    expect(view.invite).toBeNull();
    expect(view.hrefFor(2)).toBe("/executors?page=2");
  });

  it("для заявки мастеров её уровня нет — называем уровень и ведём обратно к заявке", () => {
    const view = executorsListView({ items: [], total: 0 }, search({ requestId: "r1" }), forRequest);
    expect(view.empty?.title).toBe("Мастеров уровня «Комфорт» пока нет");
    expect(view.empty?.action).toEqual({ href: "/requests/r1", label: ru.app.guest.executor.toRequest });
  });

  it("пусто — одно действие на главную; страница за концом — к первой", () => {
    const empty = executorsListView({ items: [], total: 0 }, search(), null);
    expect(empty.state).toBe("empty");
    expect(empty.empty).toEqual({ title: t.empty.title, body: t.empty.body, action: { href: "/", label: t.empty.action } });

    const beyond = executorsListView({ items: [], total: 13 }, search({ page: 9 }), null);
    expect(beyond.state).toBe("beyond");
    expect(beyond.empty).toEqual({ title: t.beyond.title, body: t.beyond.body(2), action: { href: "/executors", label: t.beyond.action } });
  });
});
