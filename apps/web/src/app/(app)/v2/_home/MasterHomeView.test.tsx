import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { count, html, text } from "@/kit/test-utils";
import type { DealListItem } from "@/modules/deal-core";
import type { IncomingListItem } from "@/modules/requests";
import type { Device } from "@/platform/device";
import { MasterHomeView, type MasterHomeData } from "./MasterHomeView";
import { masterFirstSteps, masterHome, type MasterHomeInput } from "./master-home";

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
});

function data(input: Partial<MasterHomeInput>, over: Partial<MasterHomeData> = {}): MasterHomeData {
  const view = masterHome({ deals: [], counters: [], freshCount: 0, docs: { kyc: "VERIFIED", payoutSet: true }, ...input });
  return { view, firstSteps: null, showHowTo: false, deals: [], moreDeals: 0, fresh: [], stats: { fresh: 0, earnedTiyn: 0n }, ...over };
}

const render = (d: MasterHomeData, device: Device) => html(<MasterHomeView data={d} name="Ерлан" device={device} />);

const SCREENS: { name: string; data: MasterHomeData; label: string | null; href?: string }[] = [
  {
    name: "сделка ждёт запуска",
    data: data(
      { deals: [{ id: "d1", title: "Кухня угловая", status: "PAID_HOLD", hasOpenDispute: false, next: { action: "startWork", mine: true }, consentMissing: false }] },
      { deals: [{ item: dealItem(), next: { action: "startWork", mine: true }, consentMissing: false }], stats: { fresh: 0, earnedTiyn: 8_000_000n } },
    ),
    label: t.now.start.action,
    href: "/v2/deals/d1",
  },
  {
    name: "новые заявки",
    data: data({ freshCount: 2 }, { fresh: [fresh("r1"), fresh("r2")], stats: { fresh: 2, earnedTiyn: 0n } }),
    label: t.now.fresh.action,
    href: "/v2/executor/requests?f=new",
  },
  { name: "пусто", data: data({}), label: null },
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
    expect(out).toContain('href="/v2/executor/requests/r1"');
    expect(out).toContain(ru.app.masterRequests.incoming.card.direct);
    expect(out).not.toContain(`>${ru.app.masterRequests.incoming.card.fresh}<`);
    expect(out).not.toContain(t.requests.all);
    const more = data({ freshCount: 5 }, { fresh: [fresh("r1"), fresh("r2"), fresh("r3")], stats: { fresh: 5, earnedTiyn: 0n } });
    expect(render(more, device)).toMatch(new RegExp(`>${t.requests.section}</h2><a [^>]*href="/v2/executor/requests"`));
  });

  it("первые шаги: список с прогрессом и ссылками; главное действие по-прежнему одно; когда всё сделано — списка нет", () => {
    const docs = { kyc: "NOT_SUBMITTED", payoutSet: false } as const;
    const input: Partial<MasterHomeInput> = { docs, freshCount: 2 };
    const view = masterHome({ deals: [], counters: [], freshCount: 2, docs });
    const withSteps = data(input, { firstSteps: masterFirstSteps({ docs, offered: false, primaryHref: view.primary?.href ?? null }) });
    const out = render(withSteps, device);
    expect(out).toContain(ru.app.kit.firstSteps.left(3));
    for (const label of Object.values(ru.app.masterProfile.steps)) expect(out).toContain(label);
    expect(out).toContain('href="/v2/executor/profile/kyc"');
    expect(count(out, "data-primary-action")).toBe(1);
    expect(render(data({ freshCount: 2 }), device)).not.toContain(ru.app.kit.firstSteps.progressLabel);
  });

  it("«Как взять заказ» — пока предложений не было, под «Сейчас» и первыми шагами, без строки о проверке; главное действие одно", () => {
    const howTo = ru.app.masterRequests.howTo;
    const docs = { kyc: "NOT_SUBMITTED", payoutSet: false } as const;
    const view = masterHome({ deals: [], counters: [], freshCount: 0, docs });
    const shown = render(data({ docs }, { showHowTo: true, firstSteps: masterFirstSteps({ docs, offered: false, primaryHref: view.primary?.href ?? null }) }), device);
    expect(shown).toContain(`>${howTo.title}</h2>`);
    for (const step of howTo.steps) expect(shown).toContain(step);
    expect(shown).not.toContain(howTo.beforeApproval);
    expect(shown.indexOf(ru.app.kit.firstSteps.progressLabel)).toBeLessThan(shown.indexOf(howTo.title));
    expect(count(shown, "data-primary-action")).toBe(1);
    expect(render(data({ docs }, { showHowTo: false }), device)).not.toContain(howTo.title);
  });

  it("ссылка «Замеры» — только когда её дала главная (флаг preContractFlows), и без главного действия", () => {
    const off = render(data({ freshCount: 0 }), device);
    expect(off).not.toContain('href="/v2/executor/measurements"');
    const on = render(data({ freshCount: 0 }, { measurementsHref: "/v2/executor/measurements" }), device);
    expect(on).toMatch(/<a [^>]*href="\/v2\/executor\/measurements"[^>]*>[^<]*Замеры/);
    expect(count(on, "data-primary-action")).toBe(count(off, "data-primary-action"));
  });
});
