import { describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { count, html } from "@/kit/test-utils";
import { designView } from "../../../_parts/design-files";
import { nowView as cardNow, offersView, type NowInput, type OfferInput } from "./card-view";
import { RequestCardView, type CardView } from "./RequestCardView";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }), redirect: () => undefined }));
vi.mock("@/modules/identity", () => ({ requireUser: async () => ({}) }));
vi.mock("@/modules/requests", () => ({
  cancelRequest: async () => undefined,
  cancelRequestSchema: { shape: {} },
  OFFER_SORTS: ["price", "duration", "rating"],
  // Действия доофертных шагов (флаг preContractFlows): обёртка `action` подменена, схемы и функции не вызываются.
  agreeToContract: async () => undefined,
  approveProject: async () => undefined,
  depositRefSchema: {},
  getClientRequest: async () => undefined,
  markDepositPaid: async () => undefined,
  measurementNoDeal: async () => undefined,
  noDealSchema: {},
  projectRefSchema: {},
  requestProjectChanges: async () => undefined,
  requestProjectChangesSchema: {},
  repeatRequest: async () => undefined,
  repeatRequestSchema: {},
}));
vi.mock("@/platform/action", () => ({ action: () => async () => ({ ok: true }) }));

const t = ru.app.requestCard;
const NOW = new Date("2026-12-28T10:00:00Z");
/** Заявка опубликована только что, если тест не говорит иного. */
const nowView = (i: Omit<NowInput, "publishedAt" | "now">, publishedAt: Date = NOW) => cardNow({ ...i, publishedAt, now: NOW });
/** ФИО и ИИН покупателя записаны: согласие на оферту — кнопкой, без окна с полями. */
const IDENTITY = { fullName: "Сапаров Ерлан", hasIin: true };

const offer = (id: string, price: bigint, over: Partial<OfferInput> = {}): OfferInput => ({
  id,
  status: "SENT",
  live: true,
  withDeal: false,
  open: { party: "EXECUTOR", amountTiyn: price },
  createdAt: new Date("2026-11-01T10:00:00Z"),
  priceTiyn: price,
  durationDays: 20,
  warrantyMonths: 12,
  executor: { label: `Исполнитель №${id}`, ratingAvg: 4.5, reviewsCount: 3, completedDeals: 2 },
  ...over,
});

function view(over: Partial<CardView> = {}, offers: OfferInput[] = [offer("3", 100_000_00n), offer("5", 90_000_00n)]): CardView {
  const request = { id: "r1", status: "OPEN" as const };
  return {
    id: "r1",
    title: "Кухня",
    number: 18,
    sentOn: null,
    datePassed: null,
    sent: null,
    now: nowView({ id: "r1", mode: "TENDER", path: "TZ", state: { kind: offers.length > 0 ? "choose" : "waiting", liveOffers: offers.length }, dealId: null, chosenOfferId: null }),
    repeat: false,
    push: false,
    invitations: [],
    offers: offersView(request, offers, "price"),
    details: [{ label: "Город", value: "Астана", stacked: false }],
    photos: [{ id: "p1", src: "/f/p1", alt: "Фото помещения 1 из 1" }],
    design: null,
    cancel: { offersCount: offers.length, direct: false, noRepeat: false },
    pre: null,
    ...over,
  };
}

const h1 = (out: string) => out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1];

describe.each(["mobile", "desktop"] as const)("карточка заявки, %s", (device) => {
  it("один h1 — название заявки, номер вторичной строкой, «Назад: Заявки»", () => {
    const out = html(<RequestCardView view={view()} device={device} identity={IDENTITY} />);
    expect(count(out, "<h1")).toBe(1);
    expect(h1(out)).toBe("Кухня");
    expect(out).toContain(t.numberLine(18, null));
    expect(html(<RequestCardView view={view({ sentOn: "12 ноября" })} device={device} identity={IDENTITY} />)).toContain("Заявка №18 · отправлена 12 ноября");
    expect(out).toContain('href="/requests"');
  });

  it("предложения: карточки-ссылки, «Исполнитель №N», цена; сортировка из трёх сегментов, выбран «Дешевле»", () => {
    const out = html(<RequestCardView view={view()} device={device} identity={IDENTITY} />);
    expect(out).toContain('href="/requests/r1/offers/3"');
    expect(out).toContain('href="/requests/r1/offers/5"');
    expect(out).toContain("Исполнитель №3");
    expect(count(out, 'aria-pressed="true"')).toBe(1);
    expect(count(out, 'aria-pressed="false"')).toBe(2);
    expect(out).toMatch(/aria-pressed="true"[^>]*>Дешевле/);
    expect(out).toContain(t.offers.section(2));
    // Подпись сортировки — только для диктора.
    expect(out).toContain(`<legend class="sr-only">${t.offers.sortLegend}</legend>`);
  });

  it("плашки состояния в шапке нет: состояние называет «Сейчас»", () => {
    const out = html(<RequestCardView view={view()} device={device} identity={IDENTITY} />);
    expect(out).not.toContain(ru.app.requests.state.choose(2));
    expect(out).toContain(ru.app.buyer.home.now.offers.title(2));
  });

  it("одно предложение — сортировки нет", () => {
    const out = html(<RequestCardView view={view({}, [offer("3", 1n)])} device={device} identity={IDENTITY} />);
    expect(out).not.toContain("aria-pressed");
  });

  it("главного действия нет (ждём или есть предложения): ни одного data-primary-action", () => {
    expect(count(html(<RequestCardView view={view()} device={device} identity={IDENTITY} />), "data-primary-action")).toBe(0);
  });

  it("«Посмотреть мастеров» — второстепенная ссылка на общий список с заявкой; главной кнопкой не становится", () => {
    const out = html(<RequestCardView view={view()} device={device} identity={IDENTITY} />);
    expect(out).toContain(`href="/executors?request=r1">${t.now.executors}</a>`);
    expect(count(out, "data-primary-action")).toBe(0);
    // Есть предложения — ссылка под их списком; нет — под «Сейчас».
    expect(out.indexOf(t.now.executors)).toBeGreaterThan(out.indexOf("Исполнитель №3"));
    const empty = html(<RequestCardView view={view({}, [])} device={device} identity={IDENTITY} />);
    expect(count(empty, t.now.executors)).toBe(1);
    expect(empty.indexOf(t.now.executors)).toBeGreaterThan(empty.indexOf(t.now.waiting.title));
    const direct = nowView({ id: "r1", mode: "DIRECT", path: "TZ", state: { kind: "waiting", liveOffers: 0 }, dealId: null, chosenOfferId: null });
    expect(html(<RequestCardView view={view({ now: direct })} device={device} identity={IDENTITY} />)).not.toContain("/executors");
  });

  it("отменённая: главное одно — «Отправить заново с изменениями»", () => {
    const now = nowView({ id: "r1", mode: "TENDER", path: "TZ", state: { kind: "cancelled", liveOffers: 0 }, dealId: null, chosenOfferId: null });
    const out = html(<RequestCardView view={view({ now, repeat: true, cancel: null }, [])} device={device} identity={IDENTITY} />);
    expect(count(out, "data-primary-action")).toBe(1);
    expect(out).toContain(t.now.cancelled.action);
    expect(out).toContain('id="request-repeat"');
  });

  it("«Включить уведомления» — тихой ссылкой под «Сейчас», только когда их можно включить", () => {
    const out = html(<RequestCardView view={view({ push: true }, [])} device={device} identity={IDENTITY} />);
    expect(out).toContain(`href="/notifications">${t.now.push}</a>`);
    expect(count(out, "data-primary-action")).toBe(0);
    expect(html(<RequestCardView view={view({}, [])} device={device} identity={IDENTITY} />)).not.toContain(t.now.push);
  });

  it("своя цена в торге — строкой у предложения", () => {
    const out = html(<RequestCardView view={view({}, [offer("3", 2n, { open: { party: "CLIENT", amountTiyn: 98_000_000n } })])} device={device} identity={IDENTITY} />);
    expect(out.replace(/\s/g, " ")).toContain("Вы предложили 980 000 ₸ — ждём ответа");
  });

  it("пусто: только «Сейчас / Дальше» со сроком и местом, без второй карточки-заглушки и без кнопки", () => {
    const out = html(<RequestCardView view={view({}, [])} device={device} identity={IDENTITY} />);
    expect(out).toContain(t.now.waiting.body);
    expect(out).toContain(t.now.waiting.next);
    expect(out).not.toContain(t.offers.section(0));
    expect(count(out, "data-primary-action")).toBe(0);
    expect(out).not.toContain("aria-pressed");
    expect(out).not.toContain("mailto:");
  });

  it("предложений нет больше суток: под «Сейчас» — «Посмотреть мастеров» и «Написать в поддержку», обе тихие", () => {
    const now = nowView({ id: "r1", mode: "TENDER", path: "TZ", state: { kind: "waiting", liveOffers: 0 }, dealId: null, chosenOfferId: null }, new Date(NOW.getTime() - 25 * 3_600_000));
    const out = html(<RequestCardView view={view({ now }, [])} device={device} identity={IDENTITY} />);
    expect(out).toContain(t.now.waiting.late.title);
    expect(out).toMatch(new RegExp(`href="mailto:[^"]*"[^>]*>${t.now.support}</a>`));
    expect(out.indexOf(t.now.support)).toBeGreaterThan(out.indexOf(t.now.executors));
    expect(count(out, "data-primary-action")).toBe(0);
  });

  it("дата мебели прошла — плашка сразу под «Сейчас»; не прошла — плашки нет", () => {
    const passed = { title: "Дата прошла", text: "Смените дату" };
    const out = html(<RequestCardView view={view({ datePassed: passed })} device={device} identity={IDENTITY} />);
    expect(out.indexOf(passed.title)).toBeGreaterThan(out.indexOf(ru.app.buyer.home.now.offers.title(2)));
    expect(out.indexOf(passed.title)).toBeLessThan(out.indexOf(t.offers.section(2)));
    expect(out).toContain(passed.text);
    expect(html(<RequestCardView view={view()} device={device} identity={IDENTITY} />)).not.toContain("bg-warn-soft");
  });

  it("сделка: одно главное действие «Открыть сделку» на сделку", () => {
    const request = { id: "r1", status: "CONTRACTING" as const };
    const now = nowView({ id: "r1", mode: "TENDER", path: "TZ", state: { kind: "deal", liveOffers: 0 }, dealId: "d9", chosenOfferId: null });
    const out = html(<RequestCardView view={view({ now, offers: offersView(request, [offer("3", 1n)], "price"), cancel: null })} device={device} identity={IDENTITY} />);
    expect(count(out, "data-primary-action")).toBe(1);
    expect(out).toMatch(/data-primary-action[^>]*href="\/deals\/d9"|href="\/deals\/d9"[^>]*data-primary-action/);
    expect(out).toContain(t.now.deal.action);
    // Мастер выбран: сортировать решённые предложения незачем.
    expect(out).not.toContain("aria-pressed");
  });

  it("у предложения со сделкой — «Цена сделки»; сортировки у закрытой заявки нет", () => {
    const request = { id: "r1", status: "CLOSED" as const };
    const offers = offersView(request, [offer("3", 1_020_000_00n, { status: "ACCEPTED", live: false, withDeal: true }), offer("5", 1n, { status: "DECLINED", live: false })], "price");
    const out = html(<RequestCardView view={view({ offers, cancel: null })} device={device} identity={IDENTITY} />);
    expect(count(out, t.offers.dealPrice)).toBe(1);
    expect(out).not.toContain("aria-pressed");
  });

  it("меню «Действия» только когда отмена разрешена", () => {
    expect(html(<RequestCardView view={view()} device={device} identity={IDENTITY} />)).toContain(`aria-label="${t.actions.menu}"`);
    expect(html(<RequestCardView view={view({ cancel: null })} device={device} identity={IDENTITY} />)).not.toContain(t.actions.menu);
  });

  it("разовая плашка отправки", () => {
    const out = html(<RequestCardView view={view({ sent: { title: t.sent.title, text: t.sent.text, href: "/requests/r1" } })} device={device} identity={IDENTITY} />);
    expect(out).toContain(t.sent.title);
  });

  it("фото — превью с описанием из данных", () => {
    const out = html(<RequestCardView view={view()} device={device} identity={IDENTITY} />);
    expect(out).toContain('alt="Фото помещения 1 из 1"');
    expect(out).toContain('src="/f/p1"');
  });

  it("дизайн-проект: фото галереей, PDF — ссылкой в новой вкладке, скрытый — с пометкой; без файлов раздела нет", () => {
    const d = ru.app.requests.wizard.room.design;
    const design = designView(
      [
        { id: "a", kind: "image", src: "/f/a", n: 1 },
        { id: "b", kind: "pdf", src: "/f/b.pdf", n: 2 },
        { id: "c", kind: "pdf", src: "/f/c.pdf", n: 3, hidden: true },
      ],
      d,
    );
    const out = html(<RequestCardView view={view({ design })} device={device} identity={IDENTITY} />);
    expect(out).toContain(t.details.design);
    expect(out).toContain('src="/f/a"');
    expect(out).toContain(`alt="${d.photo(1)}"`);
    expect(out).toMatch(/href="\/f\/b\.pdf"[^>]*target="_blank"/);
    expect(out).toContain(d.pdf(2));
    expect(out).toContain("Дизайн-проект, файл 2 (PDF)");
    expect(out).toContain(d.pdf(3));
    expect(count(out, d.hidden)).toBe(1);
    expect(html(<RequestCardView view={view()} device={device} identity={IDENTITY} />)).not.toContain(t.details.design);
  });

  it("устройство различают классами mobile:/desktop:, без sm:/md:/lg:", () => {
    expect(html(<RequestCardView view={view()} device={device} identity={IDENTITY} />)).not.toMatch(/class="[^"]*(?:^|\s)(?:sm|md|lg|xl):/);
  });
});

describe("раскладка по устройствам", () => {
  it("телефон: действие в ActionDock последним; компьютер: под «Сейчас», дока нет", () => {
    const request = { id: "r1", status: "CLOSED" as const };
    const now = nowView({ id: "r1", mode: "TENDER", path: "TZ", state: { kind: "deal", liveOffers: 0 }, dealId: "d9", chosenOfferId: null });
    const v = view({ now, offers: offersView(request, [], "price"), cancel: null });
    const mobile = html(<RequestCardView view={v} device="mobile" identity={IDENTITY} />);
    const desktop = html(<RequestCardView view={v} device="desktop" identity={IDENTITY} />);
    expect(mobile.lastIndexOf("data-primary-action")).toBeGreaterThan(mobile.indexOf(t.details.section));
    expect(desktop.indexOf("data-primary-action")).toBeLessThan(desktop.indexOf(t.details.section));
  });
});

describe.each(["mobile", "desktop"] as const)("карточка заявки: цели подсказок, %s", (device) => {
  it("список цен — offers-list; первая цена списка (по сортировке) — offer-card, одна", () => {
    const out = html(<RequestCardView view={view()} device={device} identity={IDENTITY} />);
    expect(count(out, 'data-guide="offers-list"')).toBe(1);
    expect(count(out, 'data-guide="offer-card"')).toBe(1);
    // «Дешевле»: первая — цена мастера №5; цель — на её ссылке, внутри списка.
    expect(out).toMatch(/<a [^>]*data-guide="offer-card"[^>]*href="\/requests\/r1\/offers\/5"|<a [^>]*href="\/requests\/r1\/offers\/5"[^>]*data-guide="offer-card"/);
    expect(out.indexOf('data-guide="offers-list"')).toBeLessThan(out.indexOf('data-guide="offer-card"'));
  });

  it("цен нет — целей нет", () => {
    const out = html(<RequestCardView view={view({}, [])} device={device} identity={IDENTITY} />);
    expect(out).not.toContain('data-guide="offers-list"');
    expect(out).not.toContain('data-guide="offer-card"');
  });
});
