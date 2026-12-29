import { describe, expect, it, vi } from "vitest";
import { brand } from "@/config/brand";
import { ru } from "@/i18n/ru";
import { count, html, text } from "@/kit/test-utils";
import type { MoneyBlock } from "@/modules/payments";
import { dealStepsView } from "../../../_parts/deal-summary";
import { designView } from "../../../_parts/design-files";
import { cancelText, deliveryView, masterMoneyView, moneyView, nowView, reportsView, reviewRows, type NowInput } from "./deal-card";
import { DealCardView, type CardView } from "./DealCardView";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }), redirect: () => undefined }));
vi.mock("@/modules/identity", () => ({ requireUser: async () => ({}) }));
vi.mock("@/modules/deal-core", () => ({ cancelDeal: async () => ({ status: "CANCELLED" }), cancelDealSchema: {} }));
vi.mock("@/platform/action", () => ({ action: () => async () => ({ ok: true }) }));

const t = ru.app.deal.card;

const awaiting: MoneyBlock = { kind: "awaiting", payment: "none", bankBalanceTiyn: 0n, isTest: true };
const held: MoneyBlock = { kind: "protected", amountTiyn: 102_000_00n, reservedAt: new Date(), operationRef: null, bankBalanceTiyn: 102_000_00n, isTest: true };

const nowBase: NowInput = {
  id: "d1",
  side: "CLIENT",
  next: { action: "pay", mine: true },
  contractId: "c1",
  actId: null,
  payTiyn: 102_000_00n,
  manual: false,
  bank: null,
  plannedReadyAt: null,
  needsPosition: false,
  cancelled: false,
  refundAll: false,
  disputeOutcome: null,
  warrantyUntil: null,
  today: "2026-12-07",
  paidAt: null,
  chatHref: "/chats/o1",
  canDispute: false,
  ecpLeft: false,
};

function view(over: Partial<CardView> = {}, block: MoneyBlock = awaiting, now: Partial<NowInput> = {}): CardView {
  const money = moneyView({ block, estimate: { priceTiyn: 100_000_00n, extraTiyn: 0n, totalTiyn: 100_000_00n }, snapshot: { priceTiyn: 100_000_00n, buyerTotalTiyn: 100_000_00n } }, "card");
  return {
    id: "d1",
    side: "CLIENT",
    title: "Кухня",
    lead: t.lead(7, "Исполнитель №4"),
    chip: null,
    now: nowView({ ...nowBase, ...now }),
    steps: dealStepsView({ status: "CREATED", signed: true, hasOpenDispute: false }, null, "CLIENT"),
    cover: null,
    money: { ...money, historyHref: "/deals/d1/money" },
    order: [{ label: t.order.city, value: "Астана" }],
    documents: [{ id: "c1", name: "Оферта № Д-1", status: "Подписан", href: "/api/documents/c1/pdf", open: ru.app.deal.openDocument.CONTRACT }],
    party: { contacts: null, chatHref: "/chats/o1" },
    reports: null,
    history: { items: [{ title: "Оферта сформирована", time: "1 ноября 2026, 10:00" }], more: true, allHref: "/deals/d1?history=all#history" },
    review: null,
    actions: { cancelText: cancelText({ side: "CLIENT", canCancel: true, status: "CREATED", block, manual: false }), disputeHref: null },
    ...over,
  };
}

const primaries = (out: string) => [...out.matchAll(/<a [^>]*data-primary-action[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => ({ href: m[1], label: m[2] }));

describe.each(["mobile", "desktop"] as const)("карточка сделки, %s", (device) => {
  it("один h1 — название заказа; «Назад: Сделки»; номер сделки и «Исполнитель №N» вторичной строкой; плашка — только когда передана", () => {
    const out = html(<DealCardView view={view()} device={device} />);
    expect(count(out, "<h1")).toBe(1);
    expect(out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe("Кухня");
    expect(out).toContain('href="/deals"');
    expect(out).toContain(t.lead(7, "Исполнитель №4"));
    // Идущая сделка: шаг называет «Сейчас», плашки нет.
    expect(out).not.toContain("data-status-chip");
    const ended = html(<DealCardView view={view({ chip: { text: ru.app.deal.status.done, tone: "accent" } }, held, { next: { action: "done", mine: false } })} device={device} />);
    expect(ended).toContain(ru.app.deal.status.done);
  });

  it("оконченная сделка: ни «Хода сделки», ни карточки «Сейчас» у завершённой; у остановленной — без «Хода сделки»", () => {
    const done = html(<DealCardView view={view({ steps: dealStepsView({ status: "SPLIT_PAYOUT", signed: true, hasOpenDispute: false }, null, "CLIENT") }, held, { next: { action: "done", mine: false } })} device={device} />);
    expect(done).not.toContain(`>${t.steps.section}<`);
    expect(done).not.toContain(t.now.done.title);
    expect(done).not.toContain(ru.app.deal.allStepsDone);
    const stopped = html(<DealCardView view={view({ steps: dealStepsView({ status: "IN_PROGRESS", signed: true, hasOpenDispute: true }, null, "CLIENT") }, held, { next: { action: "waitDispute", mine: false } })} device={device} />);
    expect(stopped).not.toContain(`>${t.steps.section}<`);
    expect(stopped).toContain(t.now.dispute.title);
    const going = html(<DealCardView view={view({}, held, { next: { action: "waitReady", mine: false } })} device={device} />);
    expect(going).toContain(`>${t.steps.section}<`);
  });

  it("завершена, гарантия действует: «Сейчас» есть — срок гарантии и ссылка в чат, без главного действия", () => {
    const out = html(<DealCardView view={view({}, held, { next: { action: "done", mine: false }, warrantyUntil: new Date("2027-12-06T19:00:00Z") })} device={device} />);
    expect(out).toContain(`>${t.now.done.title}</h2>`);
    expect(out).toContain(t.now.warranty.next("7 декабря 2027"));
    expect(out).toMatch(new RegExp(String.raw`<a [^>]*href="/chats/o1"[^>]*>[\s\S]*?${t.now.warranty.write}`));
    expect(count(out, "data-primary-action")).toBe(0);
  });

  it("«История» — со второго события; «История денег» — с первой операции", () => {
    const one = view({ history: { items: [{ title: t.history.created, time: "1 ноября 2026, 10:00" }], more: false, allHref: "/deals/d1?history=all#history" } });
    expect(html(<DealCardView view={one} device={device} />)).not.toContain(`>${t.history.section}<`);
    expect(html(<DealCardView view={view()} device={device} />)).toContain(`>${t.history.section}<`);
    const base = view();
    if (!base.money) throw new Error("ожидался блок денег");
    const noOps = view({ money: { ...base.money, historyHref: null } });
    expect(html(<DealCardView view={noOps} device={device} />)).not.toContain(t.money.history);
  });

  it("отменена до оплаты: блока денег нет, «Заказать мебель снова» — на новую заявку", () => {
    const out = html(<DealCardView view={view({ money: null, steps: dealStepsView({ status: "CANCELLED", signed: true, hasOpenDispute: false }, null, "CLIENT") }, awaiting, { next: { action: "cancelled", mine: false } })} device={device} />);
    expect(out).not.toContain('id="deal-money"');
    expect(out).not.toMatch(/К оплате|₸/);
    expect(out).toMatch(/<a [^>]*href="\/requests\/new"[^>]*>Заказать мебель снова/);
  });

  it("«Что заказано» — строками под «Заказом»; размеров и материалов нет — так и сказано, со ссылкой на чат", () => {
    const o = ru.app.deal.ordered;
    const full = html(<DealCardView view={view({ ordered: { rows: [{ label: "Тип мебели", value: "Кухня" }, { label: "Ширина", value: "320 см" }], hasParams: true, described: false } })} device={device} />);
    expect(full.indexOf(`>${t.order.section}<`)).toBeLessThan(full.indexOf(`>${o.section}<`));
    expect(full).toContain("320 см");
    expect(full).not.toContain(o.noParams);
    expect(full).not.toContain(o.photos);
    // «Проверьте … до подписи» — только на экране подписи оферты.
    expect(full).not.toContain(o.beforeSign);
    const rows = [{ label: "Тип мебели", value: "Кухня" }];
    const bare = html(<DealCardView view={view({ ordered: { rows, hasParams: false, described: false } })} device={device} />);
    expect(bare).toContain(o.noParams);
    expect(bare).toMatch(new RegExp(`href="/chats/o1"[^>]*>${o.ask}`));
    // Описал своими словами — сверяться с описанием, а не «не указаны».
    const described = html(<DealCardView view={view({ ordered: { rows, hasParams: false, described: true }, roomPhotos: [{ id: "p1", src: "/p1" }, { id: "p2", src: "/p2" }] })} device={device} />);
    expect(described).toContain(o.described);
    expect(described).not.toContain(o.noParams);
    expect(described).toContain(`alt="${o.photoAlt(2, 2)}"`);
  });

  it("«Заказ» — все строки сразу, без «Показать всё»; документы — значок ↗, «Открыть оферту» только для диктора", () => {
    const out = html(<DealCardView view={view()} device={device} />);
    const from = out.indexOf(`>${t.order.section}<`);
    const order = out.slice(from, out.indexOf("</section>", from));
    expect(order).toContain("Астана");
    expect(order).not.toContain("<details");
    expect(out).toMatch(new RegExp(`<span class="sr-only">${ru.app.deal.openDocument.CONTRACT} \\(`));
  });

  it("оплата: одно главное действие «Оплатить N ₸» на экран оплаты", () => {
    const out = html(<DealCardView view={view()} device={device} />);
    expect(primaries(out)).toHaveLength(1);
    expect(primaries(out)[0]?.href).toBe("/deals/d1/pay");
    expect(text(<DealCardView view={view()} device={device} />)).toMatch(/Оплатить 102\s000\s₸/);
  });

  it("завершённая сделка мастера: «Добавить в портфолио» — ссылкой, главного действия нет; у покупателя — главное, если у «Сейчас» своего нет", () => {
    const pf = ru.app.masterDeal.card.portfolio;
    const portfolio = { title: pf.section, body: pf.body, consent: pf.waitingConsent, add: { label: pf.add, href: "/executor/portfolio/from-deal/d1" }, lead: false, open: null, note: null };
    const done = view({ side: "EXECUTOR", portfolio }, held, { side: "EXECUTOR", next: { action: "done", mine: false } });
    const out = html(<DealCardView view={done} device={device} />);
    expect(out).toContain(`>${pf.section}<`);
    expect(primaries(out)).toEqual([]);
    expect(out).toContain('href="/executor/portfolio/from-deal/d1"');
    const ask = { ...portfolio, add: { label: ru.app.deal.showcase.portfolio.action, href: "/deals/d1/showcase" }, lead: true };
    const buyerDone = html(<DealCardView view={view({ portfolio: ask }, held, { next: { action: "done", mine: false } })} device={device} />);
    expect(primaries(buyerDone)).toEqual([{ href: "/deals/d1/showcase", label: ru.app.deal.showcase.portfolio.action }]);
    // Своё главное действие у «Сейчас» есть — «Добавить в портфолио» не спорит с ним: ссылка в блоке.
    const busy = html(<DealCardView view={view({ portfolio: ask }, held, { next: { action: "pay", mine: true } })} device={device} />);
    expect(primaries(busy)).toHaveLength(1);
    expect(primaries(busy)[0]?.href).toBe("/deals/d1/pay");
    expect(busy).toContain('href="/deals/d1/showcase"');
    // Блока нет — нет и ссылки.
    expect(html(<DealCardView view={view({ side: "EXECUTOR" }, held, { side: "EXECUTOR", next: { action: "done", mine: false } })} device={device} />)).not.toContain(pf.section);
  });

  it("ждём мастера — главного действия нет", () => {
    const out = html(<DealCardView view={view({}, held, { next: { action: "waitReady", mine: false } })} device={device} />);
    expect(out).not.toContain("data-primary-action");
    expect(out).toContain(t.now.waitReady.title);
  });

  it("деньги: одна сумма, пояснение «Что это?», «История денег»; без доплат; без слов «комиссия», «эскроу», «тестов», «платформ», «демо», «отклик»", () => {
    const out = text(<DealCardView view={view({}, held)} device={device} />);
    expect(out).not.toMatch(/Защита сделки|2\s?%/);
    expect(out).toContain(t.money.explain.label);
    expect(out).toContain(t.money.history);
    expect(out).toContain("Деньги в банке под защитой");
    // Строки «Цена по оферте» на карточке нет: она повторяла бы главную сумму (она — в истории денег).
    expect(out).not.toContain(t.money.price);
    expect(out).not.toMatch(/комисси|эскроу|тестов|платформ|демо|отклик/i);
    // До оплаты — «без доплат» видно словами.
    expect(text(<DealCardView view={view()} device={device} />)).toContain("К оплате, без доплат");
  });

  it("мастер до оферты: «Исполнитель №N», контакты скрыты с пояснением; «Написать мастеру» — в диалог", () => {
    const out = html(<DealCardView view={view()} device={device} />);
    expect(out).toContain(t.master.hidden);
    expect(out).toContain(t.master.explain.label);
    expect(out).not.toContain("tel:");
    expect(out).toContain('href="/chats/o1"');
  });

  it("отменена до подписи: нет ни «Документы появятся здесь», ни «Контакты откроются»; написать другой стороне можно", () => {
    const over = { documents: null, party: { contacts: null, ended: true, chatHref: "/chats/o1" } };
    for (const [side, words] of [["CLIENT", t.master], ["EXECUTOR", ru.app.masterDeal.card.buyer]] as const) {
      const out = html(<DealCardView view={view({ ...over, side }, awaiting, { side, next: { action: "cancelled", mine: false } })} device={device} />);
      expect(out).not.toContain(`>${t.documents.section}<`);
      expect(out).not.toContain(words.hidden);
      expect(out).toMatch(new RegExp(`href="/chats/o1"[^>]*>${words.write}`));
    }
  });

  it("спор ждёт моей позиции — одно главное действие «Изложить свою позицию»", () => {
    const out = html(<DealCardView view={view({ steps: dealStepsView({ status: "IN_PROGRESS", signed: true, hasOpenDispute: true }, null, "CLIENT") }, held, { next: { action: "waitDispute", mine: false }, needsPosition: true })} device={device} />);
    expect(primaries(out)).toEqual([{ href: "/deals/d1/dispute", label: t.now.dispute.position }]);
  });

  it("мастер после оферты: телефон ссылкой tel:, Instagram ссылкой", () => {
    const contacts = { of: "executor" as const, phone: "+77000000204", phoneDisplay: "+7 700 000 02 04", instagram: "master.kz" };
    const out = html(<DealCardView view={view({ party: { contacts, chatHref: "/chats/o1" } })} device={device} />);
    expect(out).toContain('href="tel:+77000000204"');
    expect(out).toContain('href="https://www.instagram.com/master.kz/"');
    expect(out).not.toContain(t.master.hidden);
  });

  it("контакты открыты, оплаты ещё нет — «платите только через сделку» у каждой стороны; без контактов и после оплаты — нет", () => {
    const contacts = { of: "executor" as const, phone: "+77000000204", phoneDisplay: "+7 700 000 02 04", instagram: null };
    for (const [side, words] of [["CLIENT", t.master], ["EXECUTOR", ru.app.masterDeal.card.buyer]] as const) {
      const shown = (party: Partial<CardView["party"]>) => html(<DealCardView view={view({ side, party: { contacts, chatHref: "/chats/o1", ...party } }, awaiting, { side })} device={device} />);
      expect(shown({ unpaid: true })).toContain(words.payHere);
      expect(shown({ unpaid: false })).not.toContain(words.payHere);
      expect(shown({ unpaid: true, contacts: null })).not.toContain(words.payHere);
    }
  });

  it("документы — ссылки на PDF модуля; история — «Показать всё»", () => {
    const out = html(<DealCardView view={view()} device={device} />);
    expect(out).toContain('href="/api/documents/c1/pdf"');
    expect(out).toContain('href="/deals/d1?history=all#history"');
  });

  it("«Ваш отзыв» — только когда отзыв оставлен: оценка, текст, дата", () => {
    expect(html(<DealCardView view={view()} device={device} />)).not.toContain(t.review.section);
    const rows = reviewRows({ rating: 5, text: "Всё отлично", createdAt: new Date("2026-11-14T10:00:00Z") });
    const out = text(<DealCardView view={view({ review: rows })} device={device} />);
    expect(out).toContain(t.review.section);
    expect(out).toContain(t.review.ratingValue(5));
    expect(out).toContain("Всё отлично");
    expect(out).toContain("14 ноября 2026");
  });

  it("меню «Действия» — только когда есть что делать", () => {
    expect(html(<DealCardView view={view()} device={device} />)).toContain(`aria-label="${t.actions.menu}"`);
    const none = view({ actions: { cancelText: null, disputeHref: null } });
    expect(html(<DealCardView view={none} device={device} />)).not.toContain(`aria-label="${t.actions.menu}"`);
  });
});

it("телефон: деньги сразу после «Сейчас», ход — компактно («Шаг N из 6», полная шкала по нажатию); компьютер — полная шкала", () => {
  const mobile = html(<DealCardView view={view({}, held, { next: { action: "waitReady", mine: false } })} device="mobile" />);
  expect(mobile.indexOf(t.money.section)).toBeLessThan(mobile.indexOf(t.steps.section));
  expect(mobile.indexOf(t.now.waitReady.title)).toBeLessThan(mobile.indexOf(t.money.section));
  expect(mobile).toContain(t.steps.all);
  expect(mobile).toContain("<details");
  const desktop = html(<DealCardView view={view({}, held)} device="desktop" />);
  expect(desktop).not.toContain(t.steps.all);
});

it("обложка — фото отчёта: по нажатию на весь экран; в «Ходе работ» это фото второй раз не показано; на телефоне шага под обложкой нет", () => {
  const items = reportsView([{ id: "r1", title: "Корпус готов", text: "Собрал", createdAt: new Date("2026-11-12T10:00:00Z"), photos: [{ id: "p1", src: "/f/p1.jpg" }, { id: "p2", src: "/f/p2.jpg" }] }]);
  const over = { steps: dealStepsView({ status: "IN_PROGRESS", signed: true, hasOpenDispute: false }, null, "CLIENT"), cover: { src: "/f/p1.jpg", alt: "Корпус готов" }, reports: { items, addHref: null } };
  const mobile = html(<DealCardView view={view(over, held, { next: { action: "waitReady", mine: false } })} device="mobile" />);
  expect(count(mobile, 'src="/f/p1.jpg"')).toBe(1);
  expect(mobile).toContain('src="/f/p2.jpg"');
  expect(mobile.slice(0, mobile.indexOf("photo-capsule"))).toContain('aria-haspopup="dialog"');
  // «Шаг 3 из 6» — только на фото.
  expect(count(mobile, "Шаг 3 из 6")).toBe(1);
  // Завершённая сделка: на обложке нет плашки «Все шаги пройдены».
  const done = html(<DealCardView view={view({ ...over, steps: dealStepsView({ status: "SPLIT_PAYOUT", signed: true, hasOpenDispute: false }, null, "CLIENT") }, held, { next: { action: "done", mine: false } })} device="mobile" />);
  expect(done).not.toContain("photo-capsule");
  expect(done).not.toContain(ru.app.deal.allStepsDone);
});

it("после сдачи обложка — фото сдачи: по нажатию на весь экран, в «Сдаче работы» второй раз не показано; фото отчёта остаются в «Ходе работ»", () => {
  const items = reportsView([{ id: "r1", title: "Корпус готов", text: "", createdAt: new Date("2026-11-12T10:00:00Z"), photos: [{ id: "p1", src: "/f/p1.jpg" }] }]);
  const delivery = deliveryView({ at: new Date("2026-11-20T10:00:00Z"), photos: [{ id: "p8", src: "/f/p8.jpg" }, { id: "p9", src: "/f/p9.jpg" }], marked: false, distanceM: null, withinRadius: null, radiusM: 500 });
  const over = { steps: dealStepsView({ status: "READY", signed: true, hasOpenDispute: false }, null, "CLIENT"), cover: { src: "/f/p8.jpg", alt: t.delivery.photoAlt(1) }, reports: { items, addHref: null }, delivery };
  const out = html(<DealCardView view={view(over, held, { next: { action: "signAct", mine: true }, actId: "a1" })} device="mobile" />);
  for (const src of ["/f/p8.jpg", "/f/p9.jpg", "/f/p1.jpg"]) expect(count(out, `src="${src}"`)).toBe(1);
  expect(out.slice(0, out.indexOf("photo-capsule"))).toContain('aria-haspopup="dialog"');
  expect(out).toContain(t.delivery.noGps.CLIENT);
});

it("фото-герой: обложка сразу под заголовком с шагом на стекле, сумма сразу под обложкой, «Ход работ» выше хода и «Заказа»", () => {
  const items = reportsView([{ id: "r1", title: "Корпус готов", text: "", createdAt: new Date("2026-11-12T10:00:00Z"), photos: [{ id: "p1", src: "/f/p1.jpg" }] }]);
  const over = { steps: dealStepsView({ status: "IN_PROGRESS", signed: true, hasOpenDispute: false }, null, "CLIENT"), cover: { src: "/f/p1.jpg", alt: "Корпус готов" }, reports: { items, addHref: null } };
  const mobile = html(<DealCardView view={view(over, held, { next: { action: "waitReady", mine: false } })} device="mobile" />);
  const cover = mobile.indexOf("photo-capsule");
  expect(cover).toBeGreaterThan(mobile.indexOf("<h1"));
  // Шаг сделки — на фото капсулой; сумма сразу под обложкой (раньше «Сейчас»), заголовок «Деньги» — только для диктора.
  expect(mobile.slice(cover, cover + 300)).toContain("Шаг 3 из 6");
  const sum = mobile.indexOf("Деньги в банке под защитой");
  expect(sum).toBeGreaterThan(cover);
  expect(sum).toBeLessThan(mobile.indexOf(t.now.waitReady.title));
  expect(mobile).toMatch(new RegExp(`<h2 id="deal-money" class="sr-only">${t.money.section}</h2>`));
  expect(mobile.indexOf(`>${t.reports.section}<`)).toBeLessThan(mobile.indexOf(`>${t.steps.section}<`));
  expect(mobile.indexOf(`>${t.reports.section}<`)).toBeLessThan(mobile.indexOf(`>${t.order.section}<`));
  // Компьютер: обложка — первой в основной колонке, над «Сейчас».
  const desktop = html(<DealCardView view={view(over, held, { next: { action: "waitReady", mine: false } })} device="desktop" />);
  expect(desktop.indexOf("photo-capsule")).toBeLessThan(desktop.indexOf(t.now.waitReady.title));
  // Без фото — прежний порядок, без обложки.
  expect(html(<DealCardView view={view({}, held)} device="mobile" />)).not.toContain("photo-capsule");
});

it("«…» — в строке заголовка рядом с h1 и без стекла", () => {
  for (const device of ["mobile", "desktop"] as const) {
    const out = html(<DealCardView view={view()} device={device} />);
    const row = out.slice(out.indexOf("<h1"), out.indexOf(`aria-label="${t.actions.menu}"`));
    expect(row).not.toContain("</header>");
    expect(out).not.toContain("glass-regular");
  }
});

it.each(["CLIENT", "EXECUTOR"] as const)("дизайн-проект у стороны %s: фото галереей, PDF ссылкой в новой вкладке, в «Заказе»; нет файлов — нет раздела", (side) => {
  const d = t.design;
  const design = designView(
    [
      { id: "a", kind: "image", src: "/f/a", n: 1 },
      { id: "b", kind: "pdf", src: "/f/b.pdf", n: 2 },
    ],
    d,
  );
  for (const device of ["mobile", "desktop"] as const) {
    const out = html(<DealCardView view={view({ side, design })} device={device} />);
    expect(out).toContain(d.title);
    expect(out).toContain('src="/f/a"');
    expect(out).toContain(`alt="${d.photo(1)}"`);
    expect(out).toMatch(/href="\/f\/b\.pdf"[^>]*target="_blank"/);
    expect(out).toContain("Дизайн-проект, файл 2 (PDF)");
    expect(out.indexOf(t.order.section)).toBeLessThan(out.indexOf(d.title));
  }
  expect(html(<DealCardView view={view({ side })} device="mobile" />)).not.toContain(d.title);
});

it("«Помощь» ведёт в разделы помощи: где деньги и если мебель не понравилась", () => {
  const out = html(<DealCardView view={view()} device="mobile" />);
  expect(out).toContain('href="/help#money"');
  expect(out).toContain('href="/help#not-fit"');
  const accepted = html(<DealCardView view={view({ accepted: true })} device="mobile" />);
  expect(accepted).toContain('href="/help#broken"');
  expect(accepted).not.toContain('href="/help#not-fit"');
});

it("при переводе под «Сейчас» — ссылка на почту поддержки (реквизитов в оферте нет)", () => {
  const out = html(<DealCardView view={view({}, awaiting, { next: { action: "waitPaymentConfirmation", mine: false }, manual: true })} device="desktop" />);
  expect(out).toMatch(new RegExp(`<a [^>]*href="mailto:${brand.support.email}"[^>]*>${ru.app.deal.card.now.payTransfer.support}`));
});

it("телефон: главное действие — в доке, последним на экране; компьютер — под «Сейчас»", () => {
  const mobile = html(<DealCardView view={view()} device="mobile" />);
  expect(mobile.lastIndexOf("data-primary-action")).toBeGreaterThan(mobile.indexOf(ru.app.kit.help.title));
  const desktop = html(<DealCardView view={view()} device="desktop" />);
  expect(desktop.indexOf("data-primary-action")).toBeLessThan(desktop.indexOf(t.steps.section));
});

describe.each(["mobile", "desktop"] as const)("карточка сделки мастера, %s", (device) => {
  const tm = ru.app.masterDeal.card;
  const estimate = { priceTiyn: 100_000_00n, extraTiyn: 4_000_00n, totalTiyn: 96_000_00n };

  /** Карточка глазами мастера: таблица «что сейчас», деньги, покупатель, ход работ мастера. */
  function masterView(block: MoneyBlock, now: Partial<NowInput>, over: Partial<CardView> = {}): CardView {
    return view({
      side: "EXECUTOR",
      lead: tm.lead(7),
      chip: { text: ru.app.master.deal.status.inWork, tone: "accent" },
      now: nowView({ ...nowBase, side: "EXECUTOR", payTiyn: 0n, ...now }),
      steps: dealStepsView({ status: "IN_PROGRESS", signed: true, hasOpenDispute: false }, null, "EXECUTOR"),
      money: { ...masterMoneyView({ block, estimate }), historyHref: "/deals/d1/money" },
      party: { contacts: null, chatHref: "/chats/o1" },
      reports: { items: [], addHref: null },
      actions: { cancelText: null, disputeHref: "/deals/d1/dispute" },
      ...over,
    });
  }

  it("работа идёт: одно главное действие «Сдать работу», ссылка на отчёт; деньги мастера без сумм покупателя", () => {
    const view = masterView(held, { next: { action: "submitReady", mine: true } });
    const out = html(<DealCardView view={view} device={device} />);
    expect(primaries(out)).toEqual([{ href: "/deals/d1/ready", label: ru.app.master.deal.now.ready.action }]);
    expect(out).toContain('href="/deals/d1/progress"');
    const shown = text(<DealCardView view={view} device={device} />);
    expect(shown).toContain(tm.money.youGetAfter);
    expect(shown).toContain(tm.money.protected);
    expect(shown).toContain(tm.money.guarantee);
    expect(shown).toContain(tm.money.youGet);
    expect(shown).toContain(tm.money.explain.label);
    // Ни защиты сделки покупателя, ни суммы оплаты покупателя (102 000 ₸), ни «к оплате».
    expect(shown).not.toMatch(/2\s?%|Защита сделки|102\s000|к оплате/i);
    expect(shown).not.toMatch(/комисси|эскроу|тестов|платформ|демо|отклик|заказчик|выплат/i);
  });

  it("другая сторона — «Покупатель»: контакты до оферты скрыты, «Написать покупателю»; лид — номер сделки", () => {
    const out = html(<DealCardView view={masterView(awaiting, { next: { action: "signContract", mine: true } })} device={device} />);
    expect(out).toContain(tm.buyer.section);
    expect(out).toContain(tm.buyer.hidden);
    expect(out).toContain(tm.buyer.write);
    expect(out).not.toContain(t.master.write);
    expect(out).toContain(tm.lead(7));
    expect(out).toContain('href="/help#dispute"');
    expect(out).not.toContain('href="/help#not-fit"');
  });

  it("имя покупателя — строкой в разделе «Покупатель», когда модуль его отдал", () => {
    const named = html(<DealCardView view={masterView(held, { next: { action: "startWork", mine: true } }, { party: { contacts: null, chatHref: "/chats/o1", buyerName: "Айгерим" } })} device={device} />);
    expect(named).toContain("Айгерим");
    expect(html(<DealCardView view={masterView(held, { next: { action: "startWork", mine: true } })} device={device} />)).not.toContain(`>${tm.buyer.name}<`);
  });

  it("ход работ: отчёты свежими сверху с фото, ссылка «Добавить отчёт» — когда передана", () => {
    const items = reportsView([
      { id: "r1", title: "", text: "Начали сборку", createdAt: new Date("2026-11-10T10:00:00Z"), photos: [] },
      { id: "r2", title: "Корпус готов", text: "", createdAt: new Date("2026-11-12T10:00:00Z"), photos: [{ id: "p1", src: "/f/p1.jpg" }] },
    ]);
    const out = html(<DealCardView view={masterView(held, { next: { action: "signActEcp", mine: true }, actId: "a1" }, { reports: { items, addHref: "/deals/d1/progress" } })} device={device} />);
    expect(out).toContain(t.reports.section);
    expect(out.indexOf("Корпус готов")).toBeLessThan(out.indexOf(t.reports.untitled));
    expect(out).toContain('src="/f/p1.jpg"');
    expect(out).toContain(tm.reports.add);
    expect(primaries(out)).toEqual([{ href: "/deals/d1/sign/a1", label: ru.app.master.deal.now.signAct.action }]);
  });

  it("у покупателя без отчётов блока «Ход работ» нет", () => {
    expect(html(<DealCardView view={view()} device={device} />)).not.toContain(t.reports.section);
  });

  it("покупатель видит отчёты мастера (общий заголовок «Ход работ»), без ссылки «Добавить отчёт» и без пустого состояния мастера", () => {
    const items = reportsView([{ id: "r1", title: "Корпус готов", text: "Собрал корпус", createdAt: new Date("2026-11-12T10:00:00Z"), photos: [{ id: "p1", src: "/f/p1.jpg" }] }]);
    const out = html(<DealCardView view={view({ reports: { items, addHref: null } })} device={device} />);
    expect(out).toContain(`>${t.reports.section}<`);
    expect(out).toContain("Собрал корпус");
    expect(out).toContain('src="/f/p1.jpg"');
    expect(out).not.toContain(tm.reports.add);
    expect(out).not.toContain(tm.reports.empty);
  });
});

describe("«Сдача работы» — фото результата и место сдачи", () => {
  const ready = { at: new Date("2026-11-20T10:00:00Z"), photos: [{ id: "p9", src: "/f/p9.jpg" }], marked: true, distanceM: 36, withinRadius: true, radiusM: 500 };

  for (const device of ["mobile", "desktop"] as const) {
    it(`${device}: покупатель видит фото сдачи и «в пределах радиуса»`, () => {
      const out = html(<DealCardView view={view({ delivery: deliveryView(ready) })} device={device} />);
      expect(out).toContain(`>${t.delivery.section}<`);
      expect(out).toContain('src="/f/p9.jpg"');
      expect(out).toContain("Сдано у адреса заказа");
      expect(out).not.toContain("36 м");
    });
  }

  it("дальше радиуса — предупреждение; не сдано — блока нет", () => {
    expect(text(<DealCardView view={view({ delivery: deliveryView({ ...ready, distanceM: 2021, withinRadius: false }) })} device="mobile" />)).toContain(
      "Сдано в 2021 м от адреса заказа — дальше 500 м",
    );
    expect(html(<DealCardView view={view({ delivery: null })} device="mobile" />)).not.toContain(t.delivery.section);
  });
});

describe.each(["mobile", "desktop"] as const)("карточка сделки: цели подсказок и путь сделки, %s", (device) => {
  const target = (out: string, name: string) => count(out, `data-guide="${name}"`);
  const going = () => view({ steps: dealStepsView({ status: "IN_PROGRESS", signed: true, hasOpenDispute: false }, null, "CLIENT") }, held, { next: { action: "waitReady", mine: false } });

  it("идущая сделка: «Сейчас» — deal-now, блок денег — deal-money, ход сделки — deal-path; по одной цели", () => {
    const out = html(<DealCardView view={going()} device={device} />);
    expect(target(out, "deal-now")).toBe(1);
    expect(target(out, "deal-money")).toBe(1);
    expect(target(out, "deal-path")).toBe(1);
    // Цели — вокруг своих блоков: в deal-now — заголовок «Сейчас», в deal-money — сумма блока денег, в deal-path — шкала.
    const after = (name: string) => out.slice(out.indexOf(`data-guide="${name}"`));
    expect(after("deal-now").indexOf(t.now.waitReady.title)).toBeLessThan(after("deal-now").indexOf("</section>"));
    expect(after("deal-money")).toContain(t.money.section);
    expect(after("deal-path").indexOf('role="progressbar"') >= 0 || after("deal-path").indexOf("<ol") >= 0).toBe(true);
  });

  it("ход работ: у мастера — цель work-report вокруг раздела (с «Добавить отчёт»); у покупателя и без раздела — цели нет", () => {
    const items = reportsView([{ id: "r1", title: "Корпус готов", text: "Собрал", createdAt: new Date("2026-11-12T10:00:00Z"), photos: [] }]);
    const master = html(<DealCardView view={{ ...going(), side: "EXECUTOR", reports: { items, addHref: "/deals/d1/progress" } }} device={device} />);
    expect(target(master, "work-report")).toBe(1);
    const block = master.slice(master.indexOf('data-guide="work-report"'));
    expect(block.indexOf(`>${t.reports.section}<`)).toBeGreaterThan(-1);
    expect(block.indexOf('href="/deals/d1/progress"')).toBeLessThan(block.indexOf("</section>"));
    expect(target(html(<DealCardView view={{ ...going(), reports: { items, addHref: null } }} device={device} />), "work-report")).toBe(0);
    expect(target(html(<DealCardView view={{ ...going(), side: "EXECUTOR", reports: null }} device={device} />), "work-report")).toBe(0);
  });

  it("завершённая сделка: «Сейчас» и хода нет — нет и их целей; блок денег остаётся целью", () => {
    const out = html(<DealCardView view={view({ steps: dealStepsView({ status: "SPLIT_PAYOUT", signed: true, hasOpenDispute: false }, null, "CLIENT") }, held, { next: { action: "done", mine: false } })} device={device} />);
    expect(target(out, "deal-now")).toBe(0);
    expect(target(out, "deal-path")).toBe(0);
    expect(target(out, "deal-money")).toBe(1);
  });

  it("путь сделки: отметки пройденных этапов видны без нажатия (телефон — заполненные деления полосы, компьютер — галочки шкалы)", () => {
    const v = going();
    if (v.steps.kind !== "steps") throw new Error("ожидалась шкала");
    const { done } = v.steps;
    expect(done).toBeGreaterThan(0);
    const out = html(<DealCardView view={v} device={device} />);
    const path = out.slice(out.indexOf('data-guide="deal-path"'));
    const shown = path.slice(0, path.includes("<details") ? path.indexOf("<details") : undefined);
    if (device === "mobile") {
      expect(shown).toContain("data-segmented");
      expect(shown).toContain(`aria-valuenow="${done}"`);
      expect(count(shown, '<div class="h-full w-full bg-accent"></div>')).toBe(done);
    } else {
      expect(path).not.toContain("<details");
      expect(count(shown, `, ${ru.app.kit.steps.done.toLowerCase()}`)).toBe(done);
      expect(count(shown, "lucide-check")).toBe(done);
    }
  });
});
