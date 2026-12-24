import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { offerCard, offersView, type OfferRow } from "./offers-view";

const t = ru.app.masterRequests.offers;
const NOW = new Date("2026-11-14T10:00:00Z");
const offer = (over: Partial<OfferRow> = {}): OfferRow => ({
  id: "o1",
  requestId: "r1",
  number: 1,
  title: "Кухня",
  city: "Астана",
  segment: "COMFORT",
  status: "SENT",
  priceTiyn: 50_000_000n,
  createdAt: new Date("2026-11-13T10:00:00Z"),
  dealId: null,
  ...over,
});
const list = [offer(), offer({ id: "o2", status: "ACCEPTED", dealId: "d1" }), offer({ id: "o3", status: "DECLINED" }), offer({ id: "o4", status: "WITHDRAWN" })];

describe("«Мои предложения»", () => {
  it("группы: ждут ответа, выбраны, закрыты; раздел в адресе, неизвестный — «Все»", () => {
    const ids = (show?: string) => offersView(list, show, NOW).cards.map((c) => c.id);
    expect(ids()).toEqual(["o1", "o2", "o3", "o4"]);
    expect(ids("waiting")).toEqual(["o1"]);
    expect(ids("chosen")).toEqual(["o2"]);
    expect(ids("closed")).toEqual(["o3", "o4"]);
    expect(ids("что-то")).toHaveLength(4);
  });

  it("чипы с числами и адресами", () => {
    expect(offersView(list, "closed", NOW).chips.map((c) => [c.label, c.href, c.active])).toEqual([
      [t.chip(t.chips.all, 4), "/executor/offers", false],
      [t.chip(t.chips.waiting, 1), "/executor/offers?show=waiting", false],
      [t.chip(t.chips.chosen, 1), "/executor/offers?show=chosen", false],
      [t.chip(t.chips.closed, 2), "/executor/offers?show=closed", true],
    ]);
  });

  it("пустая группа чипом не рисуется; выбранная по адресу — остаётся", () => {
    const labels = (show?: string) => offersView([offer(), offer({ id: "o2", status: "ACCEPTED" })], show, NOW).chips.map((c) => c.label);
    expect(labels()).toEqual([t.chip(t.chips.all, 2), t.chip(t.chips.waiting, 1), t.chip(t.chips.chosen, 1)]);
    expect(labels("closed")).toContain(t.chip(t.chips.closed, 0));
  });

  it("строка: «Кухня · №1», сведения — город и сегмент, когда отправлено (без срока)", () => {
    const card = offerCard(offer(), NOW);
    expect(card.title).toBe("Кухня · №1");
    expect(card.meta).toEqual(["Астана · Комфорт", "вчера"]);
  });

  it("покупатель назвал свою цену — «Ждёт вашего ответа» (ход мастера); своя цена ждёт покупателя — без плашки", () => {
    expect(offerCard(offer({ buyerPriceTiyn: 45_000_000n }), NOW)).toMatchObject({
      status: { text: t.status.buyerPrice, tone: "warn" },
      priceTiyn: 50_000_000n,
      buyerPriceTiyn: 45_000_000n,
    });
    expect(offerCard(offer({ buyerPriceTiyn: null }), NOW)).toMatchObject({ status: null, buyerPriceTiyn: null });
  });

  it("свою цену отозвал — «Назовите новую цену», суммы нет", () => {
    expect(offerCard(offer({ priceNeeded: true }), NOW)).toMatchObject({ status: { text: t.status.priceNeeded, tone: "warn" }, priceTiyn: null, buyerPriceTiyn: null });
  });

  it("пусто и пустой раздел", () => {
    expect(offersView([], undefined, NOW).empty).toBe("none");
    expect(offersView([offer()], "chosen", NOW).empty).toBe("filter");
  });

  it("карточка: цена и статус; выбранное со сделкой ведёт в сделку, остальное — в заявку", () => {
    expect(offerCard(offer(), NOW)).toMatchObject({ href: "/executor/requests/r1", priceTiyn: 50_000_000n, status: null });
    expect(offerCard(offer({ status: "ACCEPTED", dealId: "d1" }), NOW)).toMatchObject({ href: "/deals/d1", status: { text: t.status.deal, tone: "accent" } });
    expect(offerCard(offer({ status: "ACCEPTED" }), NOW).status?.text).toBe(t.status.chosen);
  });
});

describe("«Мои предложения»: замер до оферты (флаг preContractFlows)", () => {
  const pm = ru.app.masterPreContract.offers;
  const NOW2 = new Date("2026-11-14T10:00:00Z");
  const scheduledAt = new Date("2026-11-20T10:00:00Z");
  const chosen = (status: "SCHEDULED" | "DONE", finalPrice: number | null = null) =>
    offer({ status: "ACCEPTED", measurement: { status, scheduledAt, finalPrice } });

  it("флаг включён: «Замер назначен» с датой выезда; «Замер выполнен» с итоговой ценой вместо цены предложения", () => {
    const measuring = offerCard(chosen("SCHEDULED"), NOW2, { measurements: true });
    expect(measuring.status?.text).toBe(pm.measuring);
    expect(measuring.meta.at(-1)).toContain(pm.measurementAt("").trim());
    const measured = offerCard(chosen("DONE", 600_000), NOW2, { measurements: true });
    expect(measured.status?.text).toBe(pm.measured);
    expect(measured.priceTiyn).toBe(60_000_000n);
  });

  it("флаг выключен или сделка уже есть — как раньше: «Выбрано» / «Сделка» и цена предложения", () => {
    const off = offerCard(chosen("DONE", 600_000), NOW2);
    expect(off.status?.text).not.toBe(pm.measured);
    expect(off.priceTiyn).toBe(offer().priceTiyn);
    const deal = offerCard({ ...chosen("DONE", 600_000), dealId: "d1" }, NOW2, { measurements: true });
    expect(deal.status?.text).toBe(ru.app.masterRequests.offers.status.deal);
    expect(offersView([chosen("SCHEDULED")], undefined, NOW2, { measurements: true }).cards[0]?.status?.text).toBe(pm.measuring);
  });

  it("слов «отклик» и «договор» в подписях замера нет", () => {
    expect([pm.measuring, pm.measured, pm.measurementAt("1 декабря")].join(" ")).not.toMatch(/отклик|договор/i);
  });
});
