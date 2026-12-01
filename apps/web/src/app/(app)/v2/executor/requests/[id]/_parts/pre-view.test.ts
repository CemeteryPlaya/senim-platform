import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { FLOW_STEPS, flowRules } from "@/modules/requests/client";
import type { IncomingRequest, PreContractView } from "@/modules/requests";
import { formatMoney } from "@/kit";
import { offerSummary, preFlow, preView, siteRows, sizesBadge } from "./pre-view";

const t = ru.app.masterPreContract;
type Offer = NonNullable<IncomingRequest["myOffer"]>;
type Input = Parameters<typeof preView>[0];

const pre = (over: Partial<PreContractView> = {}): PreContractView => ({
  flow: "EXECUTOR_MEASURE",
  rules: flowRules("EXECUTOR_MEASURE"),
  steps: FLOW_STEPS.EXECUTOR_MEASURE,
  current: "measure",
  site: null,
  deposit: null,
  depositAmount: 10_000,
  projects: [],
  approvedProject: null,
  tolerance: null,
  ...over,
});

const offer = (over: Partial<Offer> = {}): Offer => ({
  id: "o1",
  status: "ACCEPTED",
  priceTiyn: 50_000_000n,
  dealId: null,
  durationDays: 30,
  warrantyMonths: 24,
  comment: "",
  measurementTerms: "FEE_IF_NO_DEAL",
  measurementFee: 10_000,
  measurement: null,
  ...over,
});

const input = (over: Partial<Input> = {}): Input => ({ path: "EXECUTOR_MEASURE", status: "OFFER_CHOSEN", pre: pre(), myOffer: offer(), ...over });
const measurement = (over: Partial<NonNullable<Offer["measurement"]>> = {}): NonNullable<Offer["measurement"]> => ({
  id: "m1",
  status: "SCHEDULED",
  scheduledAt: new Date("2026-12-05T10:00:00Z"),
  finalPrice: null,
  feeAccrued: null,
  result: null,
  ...over,
});

describe("доофертные шаги мастера", () => {
  it("путь ТЗ или флаг выключен (сценария нет) — шага нет", () => {
    expect(preView(input({ pre: null }))).toBeNull();
  });

  it("отправлено — ждём выбора покупателя, действия нет", () => {
    const v = preView(input({ status: "OPEN", myOffer: offer({ status: "SENT" }) }));
    expect(v?.now.title).toBe(t.now.sent.title);
    expect(v?.block).toBeNull();
  });

  it("выбран — назначить замер; назначен — итоговая цена и «Сделка не состоялась»", () => {
    expect(preView(input())?.block).toEqual({ kind: "schedule", offerId: "o1" });
    const scheduled = preView(input({ status: "MEASURING", myOffer: offer({ measurement: measurement() }) }));
    expect(scheduled?.block).toEqual({ kind: "complete", measurementId: "m1" });
    expect(scheduled?.noDeal).toEqual({ measurementId: "m1" });
  });

  it("замер без сделки — итог с платой за выезд (тенге модуля → сумма на экране)", () => {
    const v = preView(input({ status: "OPEN", myOffer: offer({ status: "DECLINED", measurement: measurement({ status: "NO_DEAL", feeAccrued: 10_000 }) }) }));
    expect(v?.now.title).toBe(t.now.noDeal.title);
    expect(v?.now.body).toContain("10");
  });

  it("залог: не отмечен — ждём, отмечен — «Залог получен»", () => {
    const deposit = pre({ flow: "MEASURE_DEPOSIT", rules: flowRules("MEASURE_DEPOSIT"), steps: FLOW_STEPS.MEASURE_DEPOSIT, current: "deposit" });
    expect(preView(input({ pre: deposit }))?.block).toBeNull();
    const marked = preView(input({ pre: { ...deposit, deposit: { status: "MARKED_PAID", amount: 10_000 } } }));
    expect(marked?.block).toEqual({ kind: "deposit", offerId: "o1" });
  });

  it("шаг проекта: форма с итоговой ценой замера одной строкой; после просьбы изменить — новая версия с комментарием", () => {
    const m = measurement({ status: "DONE", finalPrice: 600_000 });
    const v = preView(input({ status: "MEASURING", pre: pre({ current: "project" }), myOffer: offer({ measurement: m }) }));
    expect(v?.block).toMatchObject({ kind: "project", project: { kind: "form", isNewVersion: false, initial: { costLines: [{ title: "", amount: 600_000 }] } } });
    const changes = { id: "p1", version: 1, status: "CHANGES_REQUESTED" as const, materials: "ЛДСП", costLines: [{ title: "Работа", amount: 600_000 }], durationDays: 30, warrantyMonths: 24, totalPrice: 600_000, changeNote: "Дешевле", createdAt: new Date() };
    const again = preView(input({ status: "MEASURING", pre: pre({ current: "project", projects: [changes] }), myOffer: offer({ measurement: m }) }));
    expect(again?.now).toEqual({ title: t.now.changes.title, body: "Дешевле" });
    expect(again?.block).toMatchObject({ project: { kind: "form", isNewVersion: true } });
  });

  it("сделка создана — «Открыть сделку»", () => {
    const v = preView(input({ status: "CONTRACTING", myOffer: offer({ dealId: "d1" }) }));
    expect(v?.dealHref).toBe("/v2/deals/d1");
    expect(v?.block).toBeNull();
  });

  it("пометка размеров, строки замера помещения и этапы заявки", () => {
    const site = pre({ flow: "PLATFORM_MEASURER", rules: flowRules("PLATFORM_MEASURER"), steps: FLOW_STEPS.PLATFORM_MEASURER, current: "offers", site: { status: "DONE", widthCm: 300, heightCm: 250, depthCm: null, notes: "Труба", doneAt: new Date("2026-11-20T10:00:00Z") } });
    expect(sizesBadge(site)).toBe(t.sizes.site);
    expect(sizesBadge(null)).toBeNull();
    expect(siteRows(site).map((r) => r.label)).toEqual([t.site.sizes, t.site.notes, t.site.measuredAt]);
    expect(preFlow(site)?.items.find((i) => i.state === "current")?.label).toBe(ru.app.preContractFlow.steps.offers);
    expect(preFlow(null)).toBeNull();
  });

  it("своё предложение (как OfferSummary v1): предварительная цена, итоговая после замера, срок и гарантия, условия замера", () => {
    const between = [{ label: "Срок", value: "30 дней" }];
    const rows = offerSummary(offer({ measurement: measurement({ status: "DONE", finalPrice: 600_000 }) }), between);
    expect(rows.map((r) => r.label)).toEqual([t.summary.price, t.summary.finalPrice, "Срок", t.summary.terms]);
    expect(rows[0]?.value).toBe(formatMoney(50_000_000n));
    expect(rows[1]?.value).toBe(formatMoney(60_000_000n));
    expect(rows[3]?.value).toBe(t.summary.termsValue.FEE_IF_NO_DEAL(formatMoney(1_000_000n)));
    expect(offerSummary(offer({ measurementTerms: "FREE" }), []).map((r) => r.value)).toEqual([formatMoney(50_000_000n), t.summary.termsValue.FREE]);
    expect(rows.map((r) => r.value).join(" ")).not.toMatch(/исполнител|заказчик|договор|отклик/i);
  });

  it("проект «оферты до замера» после оферты: в форме — допуск цены (тенге модуля)", () => {
    const contractFirst = pre({ flow: "CONTRACT_FIRST", rules: flowRules("CONTRACT_FIRST"), steps: FLOW_STEPS.CONTRACT_FIRST, current: "project", tolerance: { price: 500_000, min: 425_000, max: 575_000 } });
    const v = preView(input({ status: "CONTRACTING", pre: contractFirst, myOffer: offer({ dealId: "d1" }) }));
    expect(v?.block).toMatchObject({ kind: "project", project: { kind: "form", tolerance: { min: 425_000, max: 575_000 } } });
    expect(v?.now.body).toContain(formatMoney(42_500_000n));
  });
});
