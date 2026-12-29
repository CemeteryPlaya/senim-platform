import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import { formatMoney } from "@/kit";
import { count, html, text } from "@/kit/test-utils";
import type { DealListItem } from "@/modules/deal-core";
import type { IncomingListItem } from "@/modules/requests";
import type { Device } from "@/platform/device";
import { MasterHomeView, type MasterHomeData } from "./MasterHomeView";
import { readinessView } from "../executor/_parts/readiness-view";
import { masterHome, masterReadiness, type MasterHomeInput, type ReadinessInput } from "./master-home";

const t = ru.app.masterRequests.home;

const dealItem = (over: Partial<DealListItem> = {}): DealListItem => ({
  id: "d1",
  number: 1,
  title: "Кухня угловая",
  status: "PAID_HOLD",
  paymentProvider: "MOCK",
  priceTiyn: 120_000_000n,
  estimate: { party: "EXECUTOR", priceTiyn: 120_000_000n, extraTiyn: 4_800_000n, totalTiyn: 115_200_000n },
  money: { kind: "protected", amountTiyn: 122_400_000n, reservedAt: new Date("2026-11-01T10:00:00Z"), operationRef: null, bankBalanceTiyn: 122_400_000n, isTest: false },
  hasOpenDispute: false,
  signed: true,
  needsPosition: false,
  executorLabel: "Исполнитель №3",
  updatedAt: new Date("2026-11-02T10:00:00Z"),
  myRole: "EXECUTOR",
  ...over,
});

const fresh = (id: string): IncomingListItem => ({
  id,
  number: 7,
  title: "Шкаф",
  mode: "DIRECT",
  segment: "COMFORT",
  style: null,
  city: "Астана",
  desiredDate: null,
  publishedAt: new Date("2026-11-13T10:00:00Z"),
  offersCount: 0,
  myOfferStatus: null as never, // тип модуля не знает про null (r.offers[0]?.status ?? null), а значение бывает
  cover: null,
  invited: false,
  buyerPriceOpen: false,
  priceNeeded: false,
});

function data(input: Partial<MasterHomeInput>, over: Partial<MasterHomeData> = {}): MasterHomeData {
  const view = masterHome({ deals: [], counters: [], freshCount: 0, docs: { kyc: "VERIFIED", payoutSet: true }, ...input });
  return { view, readiness: null, readinessSeen: false, deals: [], moreDeals: 0, fresh: [], stats: { fresh: 0, earnedTiyn: 0n }, ...over };
}

const render = (d: MasterHomeData, device: Device) => html(<MasterHomeView data={d} name="Ерлан" device={device} />);

const SCREENS: { name: string; data: MasterHomeData; label: string | null; href?: string }[] = [
  {
    name: "сделка ждёт запуска",
    data: data(
      { deals: [{ id: "d1", title: "Кухня угловая", status: "PAID_HOLD", hasOpenDispute: false, needsPosition: false, next: { action: "startWork", mine: true }, consentMissing: false, paid: false, manual: false }] },
      { deals: [{ item: dealItem(), next: { action: "startWork", mine: true }, consentMissing: false }], stats: { fresh: 0, earnedTiyn: 8_000_000n } },
    ),
    label: t.now.start.action,
    href: "/deals/d1",
  },
  {
    name: "новые заявки",
    data: data({ freshCount: 2 }, { fresh: [fresh("r1"), fresh("r2")], stats: { fresh: 2, earnedTiyn: 0n } }),
    label: t.now.fresh.action,
    href: "/executor/requests?f=new",
  },
  { name: "пусто", data: data({}), label: null },
  {
    name: "покупатель открыл спор",
    data: data(
      { deals: [{ id: "d1", title: "Кухня угловая", status: "PAID_HOLD", hasOpenDispute: true, needsPosition: true, next: { action: "waitDispute", mine: false }, consentMissing: false, paid: false, manual: false }] },
      { deals: [{ item: dealItem(), next: { action: "waitDispute", mine: false }, consentMissing: false }] },
    ),
    label: ru.app.master.deal.now.dispute.position,
    href: "/deals/d1/dispute",
  },
  { name: "документы на проверке", data: data({ docs: { kyc: "PENDING", payoutSet: true } }), label: null },
];

describe.each(["mobile", "desktop"] as const)("главная мастера (%s)", (device) => {
  it.each(SCREENS)("$name: один h1, главное действие и адрес", ({ data: d, label, href }) => {
    const out = render(d, device);
    expect(count(out, "<h1")).toBe(1);
    expect(count(out, "data-primary-action")).toBe(label ? 1 : 0);
    if (label) {
      const primary = out.match(/<a [^>]*data-primary-action[^>]*>([^<]*)<\/a>/);
      expect(primary?.[1]).toBe(label);
      if (href) expect(primary?.[0]).toContain(`href="${href}"`);
    }
  });

  it("сводка: одно число — сумма за месяц (счётчиков заявок и сделок нет); сумм покупателя нет", () => {
    const out = render(SCREENS[0]!.data, device);
    expect(count(out, "<dt")).toBe(1);
    // Крупные суммы (сводка, герой) — Money large: знак «₸» отдельным <span>, поэтому сверяем видимый текст.
    const shown = text(<MasterHomeView data={SCREENS[0]!.data} name="Ерлан" device={device} />);
    expect(out).toContain(t.stats.earned);
    expect(shown).toContain(formatMoney(8_000_000n));
    expect(out).toContain(ru.app.master.deal.line.protected);
    // 122 400 ₸-подобная сумма «в банке» (с защитой покупателя) мастеру не показывается: только его «вы получите».
    expect(shown).not.toContain(formatMoney(122_400_000n));
    expect(shown).toContain(formatMoney(115_200_000n));
  });

  it("ждём приёмку — слова карточки сделки, а не «идёт работа»; без героя название сделки — в тексте", () => {
    const d = data({ deals: [{ id: "d1", title: "Кухня угловая", status: "READY", hasOpenDispute: false, needsPosition: false, next: { action: "waitAct", mine: false }, consentMissing: false, paid: false, manual: false }] });
    const shown = text(<MasterHomeView data={d} name="Ерлан" device={device} />);
    expect(shown).toContain(ru.app.master.deal.now.waitAct.title);
    expect(shown).toContain("Сделка: Кухня угловая.");
    expect(shown).not.toContain(t.now.inWork.title);
  });

  it("оплата уже у мастера — слова карточки сделки: «банк переводит» не показывается", () => {
    const d = data({ deals: [{ id: "d1", title: "Кухня угловая", status: "ACCEPTED", hasOpenDispute: false, needsPosition: false, next: { action: "waitPayout", mine: false }, consentMissing: false, paid: true, manual: false }] });
    const shown = text(<MasterHomeView data={d} name="Ерлан" device={device} />);
    expect(shown).toContain(ru.app.master.deal.now.paid.title);
    expect(shown).not.toContain(ru.app.master.deal.now.waitPayout.title);
  });

  it("за месяц ничего не получено — сводки нет (пустое не показываем)", () => {
    expect(render(SCREENS[1]!.data, device)).not.toContain(t.stats.earned);
  });

  it("герой сделки: название сделки — заголовок героя, в теле «Сейчас» второй раз его нет", () => {
    const shown = text(<MasterHomeView data={SCREENS[0]!.data} name="Ерлан" device={device} />);
    expect(shown).toContain(t.now.start.lead);
    expect(shown).not.toContain(t.now.start.body("Кухня угловая"));
  });

  it("сделка из «Сейчас» — карточкой-героем: название ссылкой, «вы получите» крупно, «Сейчас» внутри; второй раз карточкой не повторяется", () => {
    const out = render(SCREENS[0]!.data, device);
    expect(count(out, 'data-card="hero"')).toBe(1);
    expect(count(out, ">Кухня угловая</a>")).toBe(1);
    expect(out).toContain("text-display-amount");
    expect(out).toContain(`>${t.now.start.title}</h2>`);
    // Статус называет «Сейчас»: плашки статуса в герое нет (не повторяем заголовок, плашку и кнопку).
    expect(out).not.toContain("data-status-chip");
  });

  it("компьютер — одна колонка 760 px по центру, без правой колонки; главная кнопка — внутри героя", () => {
    const out = render(SCREENS[0]!.data, "desktop");
    expect(out).toMatch(/^<div class="[^"]*desktop:max-w-home/);
    expect(out).not.toContain("grid-cols-split");
    const hero = out.slice(out.indexOf('data-card="hero"'), out.indexOf("</section>", out.indexOf('data-card="hero"')));
    expect(hero).toContain("data-primary-action");
  });

  it("новые заявки: строки-ссылки на заявку, без метки «Новая»; «Все заявки» — только когда новых больше, чем показано", () => {
    const out = render(SCREENS[1]!.data, device);
    expect(out).toContain('href="/executor/requests/r1"');
    expect(out).toContain(ru.app.masterRequests.incoming.card.direct);
    expect(out).not.toContain(`>${ru.app.masterRequests.incoming.card.fresh}<`);
    expect(out).not.toContain(t.requests.all);
    const more = data({ freshCount: 5 }, { fresh: [fresh("r1"), fresh("r2"), fresh("r3")], stats: { fresh: 5, earnedTiyn: 0n } });
    expect(render(more, device)).toMatch(new RegExp(`>${t.requests.section}</h2><a [^>]*href="/executor/requests"`));
  });

  it("готовность профиля: «Профиль готов на N%», следующий шаг ссылкой; главное действие по-прежнему одно; блока «Первые шаги» и «Как взять заказ» нет", () => {
    const docs = { kyc: "NOT_SUBMITTED", payoutSet: false } as const;
    const view = masterHome({ deals: [], counters: [], freshCount: 2, docs });
    const ready: ReadinessInput = { docs, about: "", publishedWorks: 0, offered: false };
    const readiness = masterReadiness({ ...ready, primaryHref: view.primary?.href ?? null });
    const out = render(data({ docs, freshCount: 2 }, { readiness: readiness && readinessView(readiness) }), device);
    expect(out).toContain('data-guide="readiness"');
    expect(out).toContain(masterGuides.readiness.label(0, 5));
    // Главное действие — «Новые заявки»; следующий шаг готовности (документы) — ссылкой.
    expect(out).toContain('href="/executor/profile/kyc"');
    expect(count(out, "data-primary-action")).toBe(1);
    expect(out).not.toContain(ru.app.kit.firstSteps.progressLabel);
    expect(out).not.toContain(`>${ru.app.masterRequests.howTo.title}</h2>`);
    expect(render(data({ freshCount: 2 }), device)).not.toContain('data-guide="readiness"');
  });

  it("цель «Новые заявки» (request-feed) — на списке новых заявок; нет заявок — нет цели", () => {
    expect(count(render(SCREENS[1]!.data, device), 'data-guide="request-feed"')).toBe(1);
    expect(render(SCREENS[2]!.data, device)).not.toContain('data-guide="request-feed"');
  });

  it("ссылка «Замеры» — только когда её дала главная (флаг preContractFlows), и без главного действия", () => {
    const off = render(data({ freshCount: 0 }), device);
    expect(off).not.toContain('href="/executor/measurements"');
    const on = render(data({ freshCount: 0 }, { measurementsHref: "/executor/measurements" }), device);
    expect(on).toMatch(/<a [^>]*href="\/executor\/measurements"[^>]*>[^<]*Замеры/);
    expect(count(on, "data-primary-action")).toBe(count(off, "data-primary-action"));
  });
});
