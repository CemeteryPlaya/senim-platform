import { describe, expect, it } from "vitest";
import { formatDateTime } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { FLOW_STEPS, flowRules, toleranceRange } from "@/modules/requests/client";
import type { PreContractView } from "@/modules/requests";
import type { PreContractFlow } from "@/generated/prisma/enums";
import { nowView, offersView } from "./card-view";
import { buyerPreView, offersNext, siteRows, sizesBadge, withPre, type BuyerPreInput } from "./pre-view";

const t = ru.app.buyerPreContract;
/** Заявка опубликована только что: ожидание больше суток — в card-view.test.ts. */
const SENT = { publishedAt: new Date("2026-12-28T10:00:00Z"), now: new Date("2026-12-28T10:00:00Z") };
type Project = PreContractView["projects"][number];

const pre = (flow: PreContractFlow = "EXECUTOR_MEASURE", over: Partial<PreContractView> = {}): PreContractView => ({
  flow,
  rules: flowRules(flow),
  steps: FLOW_STEPS[flow],
  current: "measure",
  site: null,
  deposit: null,
  depositAmount: 10_000,
  projects: [],
  approvedProject: null,
  tolerance: null,
  ...over,
});

const project = (over: Partial<Project> = {}): Project => ({
  id: "p1",
  version: 1,
  status: "SUBMITTED",
  materials: "ЛДСП Egger 16 мм",
  costLines: [{ title: "Изготовление и монтаж", amount: 600_000 }],
  totalPrice: 600_000,
  durationDays: 30,
  warrantyMonths: 24,
  changeNote: null,
  createdAt: new Date("2026-12-01T10:00:00Z"),
  ...over,
});

const chosen = { id: "o1", executorNumber: 7, executorLabelGen: "Исполнителя №7", priceTiyn: 50_000_000n, measurementTerms: "FEE_IF_NO_DEAL" as const, measurementFee: 5_000 };
const input = (over: Partial<BuyerPreInput> = {}): BuyerPreInput => ({ id: "r1", status: "OFFER_CHOSEN", pre: pre(), chosen, measurement: null, deal: null, ...over });
const scheduledAt = new Date("2026-12-05T10:00:00Z");
const measurement = (over: Partial<NonNullable<BuyerPreInput["measurement"]>> = {}) => ({ id: "m1", status: "SCHEDULED" as const, scheduledAt, finalPrice: null, result: null, ...over });
const money = (kzt: number) => formatMoney(BigInt(kzt) * 100n);

describe("доофертные шаги покупателя: шаг заявки", () => {
  it("путь ТЗ или флаг выключен (`pre` нет) — блоков нет", () => {
    expect(buyerPreView(input({ pre: null }))).toBeNull();
  });

  it("замер помещения: замерщик назначен — говорит об этом; не назначен — общий текст карточки", () => {
    const assigned = buyerPreView(input({ status: "PLATFORM_MEASURING", chosen: null, pre: pre("PLATFORM_MEASURER", { current: "siteMeasure", site: { status: "ASSIGNED", widthCm: null, heightCm: null, depthCm: null, notes: "", doneAt: null } }) }));
    expect(assigned?.now?.body).toBe(t.site.assigned);
    const waiting = buyerPreView(input({ status: "PLATFORM_MEASURING", chosen: null, pre: pre("PLATFORM_MEASURER", { current: "siteMeasure" }) }));
    expect(waiting?.now).toBeNull();
    expect(waiting?.flow?.items.find((i) => i.state === "current")?.label).toBe(ru.app.preContractFlow.steps.siteMeasure);
  });

  it("выбран мастер, замер ещё не назначен — «Вы выбрали …», ссылка на предложение, без действия шага", () => {
    const v = buyerPreView(input());
    expect(v?.now?.title).toBe(t.now.chosen.title("Исполнителя №7"));
    expect(v?.now?.body).toBe(t.now.chosen.body);
    expect(v?.link?.href).toBe("/requests/r1/offers/o1");
    expect(v?.block).toBeNull();
    const confirmed = buyerPreView(input({ pre: pre("MEASURE_DEPOSIT", { current: "measure", deposit: { status: "CONFIRMED", amount: 10_000 } }) }));
    expect(confirmed?.now?.body).toBe(t.now.chosen.bodyDeposit);
  });

  it("залог: не отмечен — сумма и «Я внёс залог»; отмечен — ждём мастера, действия нет", () => {
    const due = buyerPreView(input({ pre: pre("MEASURE_DEPOSIT", { current: "deposit" }) }));
    expect(due?.now?.body).toBe(t.now.deposit.body(money(10_000)));
    expect(due?.block).toEqual({ kind: "deposit", offerId: "o1" });
    const marked = buyerPreView(input({ pre: pre("MEASURE_DEPOSIT", { current: "deposit", deposit: { status: "MARKED_PAID", amount: 12_000 } }) }));
    expect(marked?.now?.body).toBe(t.now.deposit.marked);
    expect(marked?.block).toBeNull();
  });

  it("замер назначен — дата визита и «Сделка не состоится» с платой за выезд", () => {
    const v = buyerPreView(input({ status: "MEASURING", measurement: measurement() }));
    expect(v?.now?.title).toBe(t.now.scheduled.title);
    expect(v?.now?.body).toBe(t.now.scheduled.body(formatDateTime(scheduledAt)));
    expect(v?.noDeal).toEqual({ measurementId: "m1", fee: money(5_000) });
    expect(v?.block).toBeNull();
  });

  it("замер выполнен, проект ещё не прислан — итоговая цена, итог замера, «Мастер готовит проект»", () => {
    const v = buyerPreView(input({ status: "MEASURING", measurement: measurement({ status: "DONE", finalPrice: 650_000, result: "Стены ровные" }), pre: pre("EXECUTOR_MEASURE", { current: "project" }) }));
    expect(v?.measured).toEqual([
      { label: t.measured.finalPrice, value: money(650_000), stacked: false },
      { label: t.measured.result, value: "Стены ровные", stacked: true },
    ]);
    expect(v?.now?.title).toBe(t.now.projectWait.title);
    expect(v?.project?.card).toBeNull();
    expect(v?.noDeal?.measurementId).toBe("m1");
  });

  it("проект прислан — версия с расшифровкой и решение (утвердить — главное)", () => {
    const v = buyerPreView(input({ status: "MEASURING", measurement: measurement({ status: "DONE", finalPrice: 600_000 }), pre: pre("EXECUTOR_MEASURE", { current: "project", projects: [project()] }) }));
    expect(v?.now?.title).toBe(t.now.projectReview.title);
    expect(v?.block).toEqual({ kind: "decide", projectId: "p1", afterOffer: false });
    expect(v?.project?.card).toMatchObject({ status: { text: t.project.status.SUBMITTED }, totalTiyn: 60_000_000n, lines: [{ title: "Изготовление и монтаж", amountTiyn: 60_000_000n }] });
  });

  it("просьба изменить — свой комментарий в версии, ждём новую, действия нет", () => {
    const v = buyerPreView(input({ pre: pre("SELF_MEASURE", { current: "project", projects: [project({ status: "CHANGES_REQUESTED", changeNote: "Добавьте ящики" })] }) }));
    expect(v?.now?.title).toBe(t.now.projectChanges.title);
    expect(v?.project?.card?.changeNote).toBe("Добавьте ящики");
    expect(v?.block).toBeNull();
  });

  it("проект утверждён (шаг оферты) — итоговая стоимость по проекту и «Согласен, перейти к оферте»", () => {
    const approved = project({ status: "APPROVED", costLines: [{ title: "Корпус", amount: 400_000 }, { title: "Монтаж", amount: 200_000 }] });
    const v = buyerPreView(input({ status: "MEASURING", measurement: measurement({ status: "DONE", finalPrice: 600_000 }), pre: pre("EXECUTOR_MEASURE", { current: "contract", projects: [approved], approvedProject: approved }) }));
    expect(v?.now?.title).toBe(t.now.agree.title);
    expect(v?.block).toEqual({ kind: "agree", requestId: "r1" });
    expect(v?.agree?.summary.total).toEqual({ label: t.agree.projectPrice, amountTiyn: 60_000_000n });
    expect(v?.agree?.summary.lines).toHaveLength(2);
    expect(v?.agree?.payment).toBe(t.agree.payment);
    expect(v?.agree?.terms).toBeNull();
  });

  it("«оферта до замера»: сразу после выбора — согласие по цене предложения с допуском ±15 %", () => {
    const range = toleranceRange(500_000);
    const v = buyerPreView(input({ pre: pre("CONTRACT_FIRST", { current: "contract", tolerance: { price: 500_000, ...range } }) }));
    expect(v?.agree?.terms).toBe(t.agree.offerFirst(money(500_000), money(range.min), money(range.max)));
    expect(v?.agree?.summary.total).toEqual({ label: t.agree.price, amountTiyn: 50_000_000n });
    expect(v?.block?.kind).toBe("agree");
  });

  it("«оферта до замера» после оферты: «Сейчас» — сделка, проект с допуском; решение — главное, сделка — второстепенно", () => {
    const range = toleranceRange(500_000);
    const v = buyerPreView(input({ status: "CONTRACTING", deal: { id: "d1", number: 3 }, pre: pre("CONTRACT_FIRST", { current: "contract", projects: [project()], tolerance: { price: 500_000, ...range } }) }));
    expect(v?.now).toBeNull();
    expect(v?.project?.notes).toEqual([t.project.leadAfterOffer, t.project.tolerance(money(range.min), money(range.max))]);
    expect(v?.block).toEqual({ kind: "decide", projectId: "p1", afterOffer: true });
    const base = nowView({ ...SENT, id: "r1", mode: "TENDER", path: "CONTRACT_FIRST", state: { kind: "deal", liveOffers: 0 }, dealId: "d1", chosenOfferId: "o1" });
    const merged = withPre(base, v);
    expect(merged.title).toBe(base.title);
    expect(merged.primary).toBeNull();
    expect(merged.secondary).toEqual(base.primary);
  });

  it("сделка по сценарию с проектом до оферты — блоков шага нет, «Открыть сделку» остаётся главным", () => {
    const v = buyerPreView(input({ status: "CLOSED", deal: { id: "d1", number: 3 }, pre: pre("EXECUTOR_MEASURE", { current: "work" }) }));
    const base = nowView({ ...SENT, id: "r1", mode: "TENDER", path: "EXECUTOR_MEASURE", state: { kind: "deal", liveOffers: 0 }, dealId: "d1", chosenOfferId: "o1" });
    expect(withPre(base, v)).toEqual(base);
  });

  it("шаг с действием забирает главное у карточки: текст шага, главной ссылки нет", () => {
    const v = buyerPreView(input({ pre: pre("MEASURE_DEPOSIT", { current: "deposit" }) }));
    const base = nowView({ ...SENT, id: "r1", mode: "TENDER", path: "MEASURE_DEPOSIT", state: { kind: "chosen", liveOffers: 0 }, dealId: null, chosenOfferId: "o1" });
    const merged = withPre(base, v);
    expect(merged.title).toBe(t.now.deposit.title);
    expect(merged.primary).toBeNull();
  });

  it("без действия шага — ссылка шага главная («Открыть предложение»)", () => {
    const v = buyerPreView(input());
    const base = nowView({ ...SENT, id: "r1", mode: "TENDER", path: "EXECUTOR_MEASURE", state: { kind: "chosen", liveOffers: 0 }, dealId: null, chosenOfferId: "o1" });
    expect(withPre(base, v).primary).toEqual({ label: ru.app.requestCard.now.chosen.action, href: "/requests/r1/offers/o1" });
  });
});

describe("доофертные шаги покупателя: размеры и предложения", () => {
  it("пометка «по чьим размерам»: замер замерщиком выполнен, онлайн-замер; иначе — нет", () => {
    const done = { status: "DONE" as const, widthCm: 240, heightCm: 260, depthCm: 60, notes: "Розетка слева", doneAt: new Date("2026-12-01T10:00:00Z") };
    expect(sizesBadge(pre("PLATFORM_MEASURER", { site: done }))).toBe(t.sizes.site);
    expect(sizesBadge(pre("PLATFORM_MEASURER"))).toBeNull();
    expect(sizesBadge(pre("SELF_MEASURE"))).toBe(t.sizes.self);
    expect(sizesBadge(pre("EXECUTOR_MEASURE"))).toBeNull();
    expect(siteRows(pre("PLATFORM_MEASURER", { site: done })).map((r) => r.label)).toEqual([t.site.sizes, t.site.notes, t.site.measuredAt]);
    expect(siteRows(pre("PLATFORM_MEASURER"))).toEqual([]);
  });

  it("«Дальше» у пришедших предложений — шаг сценария после выбора", () => {
    expect(offersNext("EXECUTOR_MEASURE")).toBe(t.offersNext(t.nextStep.measure));
    expect(offersNext("MEASURE_DEPOSIT")).toBe(t.offersNext(t.nextStep.deposit));
    expect(offersNext("CONTRACT_FIRST")).toBe(t.offersNext(t.nextStep.contract));
    expect(offersNext("SELF_MEASURE")).toBe(t.offersNext(t.nextStep.project));
    const now = nowView({ ...SENT, id: "r1", mode: "TENDER", path: "SELF_MEASURE", state: { kind: "choose", liveOffers: 2 }, dealId: null, chosenOfferId: null });
    expect(now.next).toBe(t.offersNext(t.nextStep.project));
    // Путь ТЗ — как было.
    expect(nowView({ ...SENT, id: "r1", mode: "TENDER", path: "TZ", state: { kind: "choose", liveOffers: 2 }, dealId: null, chosenOfferId: null }).next).toBe(ru.app.requestCard.now.offers.next);
  });
});

/** Все строки словаря (результаты функций с пробными аргументами — тоже). */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") return [String((value as (...a: string[]) => unknown)("1", "2", "3"))];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

describe("словарь доофертных шагов покупателя", () => {
  it("нет слов v1 и денежных слов, которых покупатель не видит", () => {
    const bad = strings(t).filter((s) => /отклик|исполнител|заказчик|комисси|эскроу|платформ|выплат|защита сделки|(^|[^а-яё])договор(?!ит|ён)/i.test(s));
    expect(bad).toEqual([]);
  });
});

describe("предложения на доофертном пути (как `OfferCard` v1)", () => {
  const row = {
    id: "o1",
    status: "SENT" as const,
    live: true,
    priceTiyn: 50_000_000n,
    withDeal: false,
    open: null,
    durationDays: 30,
    warrantyMonths: 12,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    executor: { label: "Исполнитель №7", ratingAvg: 0, reviewsCount: 0, completedDeals: 0 },
    measurementTerms: "FEE_IF_NO_DEAL" as const,
    measurementFee: 5_000,
  };

  it("цена — «Предварительная цена», под условиями — условия замера; путь ТЗ — как было", () => {
    const [pre] = offersView({ id: "r1", status: "OPEN", pre: true }, [row], "price").rows;
    expect(pre).toMatchObject({ priceLabel: t.offer.price, measurement: t.offer.terms.FEE_IF_NO_DEAL(money(5_000)) });
    const [tz] = offersView({ id: "r1", status: "OPEN" }, [row], "price").rows;
    expect(tz).toMatchObject({ priceLabel: null, measurement: null });
    // Торга на доофертном пути нет: «цена не действует» была бы неправдой.
    expect(pre.bargain).toBeNull();
  });
});
