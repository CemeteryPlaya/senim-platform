import { ru } from "@/i18n/ru";
import { describe, expect, it } from "vitest";
import type { NextAction } from "@/modules/deal-core";
import {
  buyerHome,
  dealProgress,
  type HomeDealInput,
  type HomeInput,
  type HomeRequestInput,
  type NowKind,
  type PrimaryAction,
} from "./buyer-home";

const deal = (over: Partial<HomeDealInput> & { action?: NextAction; mine?: boolean } = {}): HomeDealInput => {
  const { action, mine = false, ...rest } = over;
  return {
    id: "d1",
    title: "Кухня",
    status: "CREATED",
    hasOpenDispute: false,
    paid: false,
    needsPosition: false,
    transferTiyn: null,
    next: action ? { action, mine } : null,
    ...rest,
  };
};

/** n действующих предложений (торг идёт). */
const live = (n: number) => Array.from({ length: n }, () => ({ live: true, deal: null }));

const request = (over: Partial<HomeRequestInput> = {}): HomeRequestInput => ({
  id: "r1",
  number: 1,
  title: "Кухня",
  status: "OPEN",
  mode: "TENDER",
  offers: [],
  ...over,
});

type Case = {
  name: string;
  input: HomeInput;
  now: NowKind;
  primary: PrimaryAction["kind"] | null;
  href?: string;
  secondary?: string;
};

const CASES: Case[] = [
  { name: "ничего нет — заказать", input: { deals: [], requests: [] }, now: "empty", primary: "order", href: "/requests/new" },
  { name: "сделки только завершённые, отзыв не нужен — заказать", input: { deals: [deal({ status: "SPLIT_PAYOUT", paid: true, action: "done" })], requests: [] }, now: "empty", primary: "order" },
  { name: "отменённая заявка — заказать", input: { deals: [], requests: [request({ status: "CANCELLED" })] }, now: "empty", primary: "order" },
  { name: "подписать оферту", input: { deals: [deal({ action: "signContract", mine: true })], requests: [] }, now: "sign-offer", primary: "signOffer", href: "/deals/d1" },
  { name: "оплатить", input: { deals: [deal({ action: "pay", mine: true })], requests: [] }, now: "pay", primary: "pay", href: "/deals/d1" },
  { name: "принять мебель", input: { deals: [deal({ status: "READY", paid: true, action: "signAct", mine: true })], requests: [] }, now: "accept", primary: "accept", href: "/deals/d1" },
  { name: "оставить отзыв (сделка завершена)", input: { deals: [deal({ status: "SPLIT_PAYOUT", paid: true, action: "leaveReview", mine: true })], requests: [] }, now: "review", primary: "review", href: "/deals/d1" },
  { name: "моё действие важнее предложений и черновика", input: { deals: [deal({ action: "pay", mine: true })], requests: [request({ offers: live(3) }), request({ id: "r2", status: "DRAFT" })] }, now: "pay", primary: "pay" },
  { name: "оплата срочнее подписи оферты в другой сделке", input: { deals: [deal({ id: "a", action: "signContract", mine: true }), deal({ id: "b", action: "pay", mine: true })], requests: [] }, now: "pay", primary: "pay", href: "/deals/b" },
  { name: "одинаково срочные — самая свежая (первая в списке)", input: { deals: [deal({ id: "a", action: "pay", mine: true }), deal({ id: "b", action: "pay", mine: true })], requests: [] }, now: "pay", primary: "pay", href: "/deals/a" },
  { name: "сделка ждёт мастера — без главного действия", input: { deals: [deal({ status: "IN_PROGRESS", paid: true, action: "waitReady" })], requests: [] }, now: "deal-waiting", primary: null },
  { name: "ждём банк — без главного действия", input: { deals: [deal({ status: "ACCEPTED", paid: true, action: "waitPayout" })], requests: [] }, now: "deal-waiting", primary: null },
  { name: "ожидание сделки важнее заявки с предложениями", input: { deals: [deal({ status: "PAID_HOLD", paid: true, action: "waitStart" })], requests: [request({ offers: live(2) })] }, now: "deal-waiting", primary: null },
  { name: "открытый спор — без главного действия, ссылка в сделку", input: { deals: [deal({ status: "READY", paid: true, hasOpenDispute: true, action: "waitDispute" })], requests: [] }, now: "deal-dispute", primary: null, secondary: "/deals/d1" },
  { name: "спор ждёт моей позиции — изложить её", input: { deals: [deal({ status: "READY", paid: true, hasOpenDispute: true, needsPosition: true, action: "waitDispute" })], requests: [] }, now: "deal-dispute", primary: "position", href: "/deals/d1/dispute" },
  { name: "из двух споров — тот, что ждёт моей позиции", input: { deals: [deal({ id: "a", status: "READY", paid: true, hasOpenDispute: true, action: "waitDispute" }), deal({ id: "b", status: "READY", paid: true, hasOpenDispute: true, needsPosition: true, action: "waitDispute" })], requests: [] }, now: "deal-dispute", primary: "position", href: "/deals/b/dispute" },
  { name: "спор раньше обычного ожидания", input: { deals: [deal({ id: "a", status: "IN_PROGRESS", paid: true, action: "waitReady" }), deal({ id: "b", status: "READY", paid: true, hasOpenDispute: true, action: "waitDispute" })], requests: [] }, now: "deal-dispute", primary: null, secondary: "/deals/b" },
  { name: "спор важнее отзыва по другой сделке", input: { deals: [deal({ id: "a", status: "SPLIT_PAYOUT", paid: true, action: "leaveReview", mine: true }), deal({ id: "b", status: "READY", paid: true, hasOpenDispute: true, action: "waitDispute" })], requests: [] }, now: "deal-dispute", primary: null, secondary: "/deals/b" },
  { name: "запрошен перевод — ссылка в сделку", input: { deals: [deal({ action: "waitPaymentConfirmation", transferTiyn: 58_000_000n })], requests: [] }, now: "deal-transfer", primary: null, secondary: "/deals/d1" },
  { name: "перевод ждёт меня — раньше сделки, где делает мастер", input: { deals: [deal({ id: "a", status: "IN_PROGRESS", paid: true, action: "waitReady" }), deal({ id: "b", action: "waitPaymentConfirmation", transferTiyn: 58_000_000n })], requests: [] }, now: "deal-transfer", primary: null, secondary: "/deals/b" },
  { name: "идущая сделка важнее отзыва", input: { deals: [deal({ id: "a", status: "SPLIT_PAYOUT", paid: true, action: "leaveReview", mine: true }), deal({ id: "b", status: "IN_PROGRESS", paid: true, action: "waitReady" })], requests: [] }, now: "deal-waiting", primary: null },
  { name: "отзыв — последним: после заявки с предложениями, отправленной заявки и черновика", input: { deals: [deal({ status: "SPLIT_PAYOUT", paid: true, action: "leaveReview", mine: true })], requests: [request({ id: "dr", status: "DRAFT" })] }, now: "draft", primary: "draft" },
  { name: "моё действие важнее чужого спора", input: { deals: [deal({ id: "a", status: "READY", paid: true, hasOpenDispute: true, action: "waitDispute" }), deal({ id: "b", action: "pay", mine: true })], requests: [] }, now: "pay", primary: "pay", href: "/deals/b" },
  { name: "не удалось прочитать «что дальше» — открыть сделку, без кнопки", input: { deals: [deal({ status: "IN_PROGRESS", paid: true })], requests: [] }, now: "deal-unknown", primary: null, secondary: "/deals/d1" },
  { name: "заявка с предложениями", input: { deals: [], requests: [request({ offers: live(3) })] }, now: "offers", primary: "offers", href: "/requests/r1" },
  {
    name: "предложения есть, но торг по ним закрыт (не действуют) — ждём предложений, как в «Моих заявках» и карточке",
    input: { deals: [], requests: [request({ offers: [{ live: false, deal: null }, { live: false, deal: null }] })] },
    now: "request-waiting",
    primary: null,
    secondary: "/requests/r1",
  },
  { name: "предложения важнее черновика", input: { deals: [], requests: [request({ id: "d", status: "DRAFT" }), request({ id: "o", offers: live(1) })] }, now: "offers", primary: "offers", href: "/requests/o" },
  { name: "черновик", input: { deals: [], requests: [request({ id: "dr", status: "DRAFT" })] }, now: "draft", primary: "draft", href: "/requests/new?draft=dr" },
  { name: "отправленная заявка важнее черновика", input: { deals: [], requests: [request({ id: "dr", status: "DRAFT" }), request({ id: "w" })] }, now: "request-waiting", primary: null, secondary: "/requests/w" },
  { name: "заявка без предложений — ждём, ссылка на заявку", input: { deals: [], requests: [request()] }, now: "request-waiting", primary: null, secondary: "/requests/r1" },
  { name: "замер площадки — тоже ждём", input: { deals: [], requests: [request({ status: "PLATFORM_MEASURING" })] }, now: "request-waiting", primary: null, secondary: "/requests/r1" },
  { name: "мастер выбран, сделки ещё нет", input: { deals: [], requests: [request({ status: "MEASURING", offers: live(2) })] }, now: "request-chosen", primary: null, secondary: "/requests/r1" },
  { name: "заявка CLOSED (сделка создана) сама не «Сейчас»", input: { deals: [], requests: [request({ status: "CLOSED" })] }, now: "empty", primary: "order" },
  { name: "заявка с созданной сделкой (CONTRACTING) сама не «Сейчас»", input: { deals: [], requests: [request({ status: "CONTRACTING" })] }, now: "empty", primary: "order" },
];

describe("buyerHome: что сейчас", () => {
  it.each(CASES)("$name", ({ input, now, primary, href, secondary }) => {
    const view = buyerHome(input);
    expect(view.now.kind).toBe(now);
    expect(view.primary?.kind ?? null).toBe(primary);
    if (href) expect(view.primary?.href).toBe(href);
    expect(view.secondary?.href).toBe(secondary);
    // Главное действие и ссылка «второстепенное» не бывают вместе: на экране одно главное.
    expect(view.primary !== null && view.secondary !== null).toBe(false);
  });

  it("число предложений и заявка — в «Сейчас»", () => {
    const view = buyerHome({ deals: [], requests: [request({ id: "o", number: 7, offers: live(4) })] });
    expect(view.now.offersCount).toBe(4);
    expect(view.now.request?.number).toBe(7);
  });

  it("что ждём — в «Сейчас» (подпись), неизвестное ожидание — общая", () => {
    expect(buyerHome({ deals: [deal({ status: "IN_PROGRESS", paid: true, action: "waitReady" })], requests: [] }).now.waitAction).toBe("waitReady");
    expect(buyerHome({ deals: [deal({ status: "IN_PROGRESS", paid: true, action: "none" })], requests: [] }).now.waitAction).toBeNull();
    // Спор решён, деньги уходят мастеру: модуль отвечает «ждём возврат», но возврата может и не быть.
    expect(buyerHome({ deals: [deal({ status: "READY", paid: true, action: "waitRefund" })], requests: [] }).now.waitAction).toBe("waitRefund");
    expect(buyerHome({ deals: [deal({ status: "READY", paid: true, payout: true, action: "waitRefund" })], requests: [] }).now.waitAction).toBeNull();
  });
});

describe("buyerHome: мастер опаздывает", () => {
  const TODAY = "2026-12-24";
  const at = (date: string) => new Date(`${date}T09:00:00+05:00`);
  const paid = (date: string, over: Partial<HomeDealInput> = {}) => deal({ status: "PAID_HOLD", paid: true, action: "waitStart", paidAt: at(date), ...over });
  const planned = (date: string, over: Partial<HomeDealInput> = {}) => deal({ status: "IN_PROGRESS", paid: true, action: "waitReady", plannedReadyAt: at(date), ...over });
  const home = (...deals: HomeDealInput[]) => buyerHome({ deals, requests: [] }, TODAY);

  it("не начал с 4-го дня после оплаты: день оплаты и ссылка в сделку", () => {
    const view = home(paid("2026-12-20"));
    expect(view.now).toMatchObject({ kind: "deal-waiting", waitAction: "waitStart", lateSince: at("2026-12-20") });
    expect(view.secondary?.href).toBe("/deals/d1");
    expect(view.primary).toBeNull();
  });

  it("срок готовности прошёл: день срока и ссылка в сделку", () => {
    const view = home(planned("2026-12-23"));
    expect(view.now).toMatchObject({ kind: "deal-waiting", waitAction: "waitReady", lateSince: at("2026-12-23") });
    expect(view.secondary?.href).toBe("/deals/d1");
  });

  it.each([
    ["оплачено 3 дня назад", paid("2026-12-21")],
    ["сегодня — день срока", planned("2026-12-24")],
    ["даты оплаты нет", deal({ status: "PAID_HOLD", paid: true, action: "waitStart" })],
    ["срок есть, но работа сдана и ждём другое", planned("2026-12-01", { status: "ACCEPTED", next: { action: "waitPayout", mine: false } })],
  ])("%s — обычное ожидание, без ссылки", (_name, input) => {
    const view = home(input);
    expect(view.now).toMatchObject({ kind: "deal-waiting", lateSince: null });
    expect(view.secondary).toBeNull();
  });

  it("сделка, где мастер опаздывает, — раньше свежей, где всё по плану", () => {
    expect(home(planned("2027-01-15", { id: "fresh" }), paid("2026-12-10", { id: "late" })).deal?.id).toBe("late");
  });
});

describe("buyerHome: сделка и заявки ниже «Сейчас»", () => {
  it("карточка сделки — та, о которой «Сейчас»", () => {
    const view = buyerHome({
      deals: [
        deal({ id: "a", status: "IN_PROGRESS", paid: true, action: "waitReady" }),
        deal({ id: "b", action: "pay", mine: true }),
        deal({ id: "c", status: "READY", paid: true, action: "waitMasterActSignature" }),
      ],
      requests: [],
    });
    expect(view.deal?.id).toBe("b");
  });

  it("без срочного — самая свежая идущая; завершённые не считаются", () => {
    const view = buyerHome({
      deals: [deal({ id: "a", status: "SPLIT_PAYOUT", paid: true, action: "done" }), deal({ id: "b", status: "IN_PROGRESS", paid: true, action: "waitReady" })],
      requests: [],
    });
    expect(view.deal?.id).toBe("b");
  });

  it("оплата закрыта до согласия мастера для банка: не «Оплатите», а ожидание без кнопки (то же правило, что в карточке)", () => {
    const view = buyerHome({ deals: [deal({ id: "a", action: "pay", mine: true, payWaitsMaster: true })], requests: [] });
    expect(view.now).toMatchObject({ kind: "deal-waiting", waitAction: "waitMasterBank" });
    expect(view.primary).toBeNull();
    expect(ru.app.buyer.home.now.waiting.waitMasterBank).toBe(ru.app.deal.card.now.payWaitMaster.title);
    // Другая сделка ждёт моей оплаты по-настоящему — она и главная.
    const two = buyerHome({ deals: [deal({ id: "a", action: "pay", mine: true, payWaitsMaster: true }), deal({ id: "b", action: "pay", mine: true })], requests: [] });
    expect(two.primary).toEqual({ kind: "pay", href: "/deals/b" });
  });

  it("сумма перевода — в «Сейчас»; у остальных ожиданий её нет", () => {
    expect(buyerHome({ deals: [deal({ action: "waitPaymentConfirmation", transferTiyn: 58_000_000n })], requests: [] }).now.transferTiyn).toBe(58_000_000n);
    expect(buyerHome({ deals: [deal({ action: "waitPaymentConfirmation" })], requests: [] }).now.transferTiyn).toBeNull();
  });

  it("считает идущие сделки и все сделки: по ним экран решает, нужна ли ссылка «Все сделки»", () => {
    const view = buyerHome({
      deals: [
        deal({ id: "a", action: "pay", mine: true }),
        deal({ id: "b", status: "IN_PROGRESS", paid: true, action: "waitReady" }),
        deal({ id: "c", status: "SPLIT_PAYOUT", paid: true, action: "done" }),
        deal({ id: "d", status: "CANCELLED", action: "cancelled" }),
      ],
      requests: [],
    });
    expect(view.dealCounts).toEqual({ running: 2, all: 4 });
  });

  it("отзыв по завершённой сделке: карточка — она", () => {
    const view = buyerHome({ deals: [deal({ id: "a", status: "SPLIT_PAYOUT", paid: true, action: "leaveReview", mine: true })], requests: [] });
    expect(view.deal?.id).toBe("a");
  });

  it("заявок не больше двух, заявка из «Сейчас» отдельно не повторяется, отменённые и закрытые не видны", () => {
    const view = buyerHome({
      deals: [],
      requests: [
        request({ id: "o", offers: live(2) }),
        request({ id: "w1" }),
        request({ id: "w2", status: "MEASURING" }),
        request({ id: "w3" }),
        request({ id: "x", status: "CANCELLED" }),
        request({ id: "c", status: "CLOSED" }),
      ],
    });
    expect(view.now.request?.id).toBe("o");
    expect(view.requests.map((r) => r.id)).toEqual(["w1", "w2"]);
  });

  it("ожидание заявки: она в «Сейчас», а не вторым разом в списке", () => {
    const view = buyerHome({ deals: [], requests: [request({ id: "w1" })] });
    expect(view.requests).toEqual([]);
  });

  it("заявка, по которой идёт сделка (CONTRACTING, CLOSED), в списке заявок не дублируется", () => {
    const view = buyerHome({
      deals: [deal({ action: "pay", mine: true })],
      requests: [request({ id: "c", status: "CONTRACTING", offers: live(2) }), request({ id: "z", status: "CLOSED" }), request({ id: "w" })],
    });
    expect(view.requests.map((r) => r.id)).toEqual(["w"]);
  });

  it("пусто — списка и сделки нет: пустое состояние не повторяется отдельной карточкой", () => {
    const view = buyerHome({ deals: [], requests: [] });
    expect(view.requests).toEqual([]);
    expect(view.deal).toBeNull();
  });

  it("черновик, пока важнее другое, остаётся в списке", () => {
    const view = buyerHome({ deals: [deal({ action: "pay", mine: true })], requests: [request({ id: "dr", status: "DRAFT" })] });
    expect(view.requests.map((r) => r.id)).toEqual(["dr"]);
  });
});

describe("buyerHome: первые шаги", () => {
  it("новый человек: профиль пройден; первый невыполненный шаг — без ссылки (это главное действие «Сейчас»)", () => {
    const view = buyerHome({ deals: [], requests: [] });
    expect(view.firstSteps).toEqual({ order: { done: false }, master: { done: false }, sign: { done: false }, pay: { done: false } });
    expect(view.primary?.kind).toBe("order");
  });

  it("с заявкой: заказ сделан, текущий шаг — выбор мастера, без ссылки", () => {
    expect(buyerHome({ deals: [], requests: [request()] }).firstSteps).toEqual({ order: { done: true }, master: { done: false }, sign: { done: false }, pay: { done: false } });
  });

  it("черновик — ещё не заказ", () => {
    expect(buyerHome({ deals: [], requests: [request({ status: "DRAFT" })] }).firstSteps?.order.done).toBe(false);
  });

  it("сделка ждёт моей подписи: текущий шаг — оферта, оплата ещё впереди и ведёт в сделку", () => {
    expect(buyerHome({ deals: [deal({ action: "signContract", mine: true })], requests: [] }).firstSteps).toEqual({
      order: { done: true },
      master: { done: true },
      sign: { done: false },
      pay: { done: false, href: "/deals/d1" },
    });
  });

  it.each([
    ["ждём подпись мастера", "waitContractSignature", false],
    ["пора платить", "pay", true],
    ["банк подтверждает оплату", "waitPaymentConfirmation", false],
  ] as const)("моя подпись стоит (%s): оферта пройдена, текущий шаг — оплата", (_name, action, mine) => {
    expect(buyerHome({ deals: [deal({ action, mine })], requests: [] }).firstSteps).toEqual({
      order: { done: true },
      master: { done: true },
      sign: { done: true },
      pay: { done: false },
    });
  });

  it("«что дальше» по сделке неизвестно — подпись не считаем поставленной", () => {
    expect(buyerHome({ deals: [deal()], requests: [] }).firstSteps?.sign.done).toBe(false);
  });

  it("единственная отменённая до оплаты сделка: шаги не выполнены, «Сейчас» — «Закажите мебель», без противоречия", () => {
    const view = buyerHome({ deals: [deal({ status: "CANCELLED", action: "cancelled" })], requests: [] });
    expect(view.firstSteps).toEqual({ order: { done: false }, master: { done: false }, sign: { done: false }, pay: { done: false } });
    expect(view.now.kind).toBe("empty");
    expect(view.deal).toBeNull();
  });

  it("возвращённая сделка путь тоже не продвигает; первые шаги остаются", () => {
    const view = buyerHome({ deals: [deal({ status: "REFUNDED", paid: true, action: "refunded" })], requests: [] });
    expect(view.firstSteps?.order.done).toBe(false);
    expect(view.now.kind).toBe("empty");
  });

  it("есть оплаченная идущая или завершённая сделка — первых шагов нет", () => {
    expect(buyerHome({ deals: [deal({ status: "IN_PROGRESS", paid: true, action: "waitReady" })], requests: [] }).firstSteps).toBeNull();
    expect(buyerHome({ deals: [deal({ status: "SPLIT_PAYOUT", paid: true, action: "done" })], requests: [] }).firstSteps).toBeNull();
  });
});

describe("buyerHome: дополнительные случаи", () => {
  it("банк подтверждает оплату: ждём, без главного действия, подпись ожидания", () => {
    const view = buyerHome({ deals: [deal({ action: "waitPaymentConfirmation" })], requests: [] });
    expect(view.now).toMatchObject({ kind: "deal-waiting", waitAction: "waitPaymentConfirmation" });
    expect(view.primary).toBeNull();
  });

  it("ждём подпись оферты мастером", () => {
    const view = buyerHome({ deals: [deal({ action: "waitContractSignature" })], requests: [] });
    expect(view.now).toMatchObject({ kind: "deal-waiting", waitAction: "waitContractSignature" });
    expect(view.primary).toBeNull();
  });

  it("«что дальше» неизвестно: «Откройте сделку» со ссылкой на сделку, без главного действия", () => {
    const view = buyerHome({ deals: [deal({ status: "IN_PROGRESS", paid: true })], requests: [] });
    expect(view.now.kind).toBe("deal-unknown");
    expect(view.primary).toBeNull();
    expect(view.secondary?.href).toBe("/deals/d1");
  });

  it("отменённая и возвращённая сделки не «идут»: карточки сделки нет", () => {
    for (const status of ["CANCELLED", "REFUNDED"] as const) {
      const view = buyerHome({ deals: [deal({ status, action: status === "CANCELLED" ? "cancelled" : "refunded" })], requests: [request({ offers: live(1) })] });
      expect(view.deal).toBeNull();
      expect(view.now.kind).toBe("offers");
    }
  });

  it("сделка и заявка с предложениями одновременно: «Сейчас» — сделка, заявка остаётся в списке", () => {
    const view = buyerHome({ deals: [deal({ status: "IN_PROGRESS", paid: true, action: "waitReady" })], requests: [request({ id: "o", offers: live(3) })] });
    expect(view.now.kind).toBe("deal-waiting");
    expect(view.requests.map((r) => r.id)).toEqual(["o"]);
  });

  it("сделка с моим действием важнее заявки с предложениями; главное действие одно", () => {
    const view = buyerHome({ deals: [deal({ action: "pay", mine: true })], requests: [request({ offers: live(3) })] });
    expect(view.primary?.kind).toBe("pay");
  });

  it("больше пяти сделок: срочное действие по шестой находится", () => {
    const quiet = Array.from({ length: 5 }, (_, i) => deal({ id: `q${i}`, status: "IN_PROGRESS", paid: true, action: "waitReady" }));
    const view = buyerHome({ deals: [...quiet, deal({ id: "sixth", status: "READY", paid: true, action: "signAct", mine: true })], requests: [] });
    expect(view.now.kind).toBe("accept");
    expect(view.primary?.href).toBe("/deals/sixth");
    expect(view.deal?.id).toBe("sixth");
  });
});

describe("dealProgress", () => {
  it.each([
    ["CREATED", false, 0],
    ["CREATED", true, 1],
    ["PAID_HOLD", true, 2],
    ["IN_PROGRESS", true, 2],
    ["READY", true, 4],
    ["ACCEPTED", true, 5],
    ["SPLIT_PAYOUT", true, 6],
  ] as const)("%s, оферта заключена: %s — пройдено шагов %i из 6", (status, signed, done) => {
    expect(dealProgress({ status, signed, hasOpenDispute: false })).toEqual({ kind: "steps", done, total: 6 });
  });

  it("спор, отмена, возврат — «остановлено»", () => {
    expect(dealProgress({ status: "READY", signed: true, hasOpenDispute: true })).toEqual({ kind: "stopped", reason: "dispute" });
    expect(dealProgress({ status: "CANCELLED", signed: true, hasOpenDispute: false })).toEqual({ kind: "stopped", reason: "cancelled" });
    expect(dealProgress({ status: "REFUNDED", signed: true, hasOpenDispute: false })).toEqual({ kind: "stopped", reason: "refunded" });
  });
});
