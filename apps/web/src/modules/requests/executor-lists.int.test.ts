import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { actingAs, makeClient, makeExecutor } from "../../../test/factories";
import { makeAccepted, makeOpenRequest, offerInput, openProposal, withFeature } from "../../../test/factories/requests";
import { announceToExecutors } from "./announce";
import { acceptPrice, listIncomingRequests, listMyOffers, proposePrice, sendOffer, withdrawOffer, withdrawPrice } from "./index";

const code = (p: Promise<unknown>) => p.then(() => "OK", (e: { code?: string }) => e.code ?? String(e));

async function photo(client: { id: string }, n: number) {
  return db.storedFile.create({
    data: { storageKey: `test/room-${client.id}-${n}`, provider: "local", purpose: "REQUEST_ROOM", contentType: "image/jpeg", size: 1, sha256: "x", uploadedById: client.id },
  });
}

describe("входящие заявки исполнителя: обложка карточки", () => {
  it("первое фото помещения; без фото — null", async () => {
    const client = await makeClient();
    const withPhotos = await makeOpenRequest(client, { segment: "COMFORT" });
    const without = await makeOpenRequest(client, { segment: "COMFORT" });
    const [a, b] = [await photo(client, 1), await photo(client, 2)];
    // Фото помещения прикрепляются к заявке мастером; после отправки — тем же полем заявки.
    await db.storedFile.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { requestId: withPhotos } });
    await db.storedFile.update({ where: { id: b.id }, data: { sortOrder: 1 } });

    const list = await listIncomingRequests(await makeExecutor({ segment: "COMFORT" }));
    const cover = (id: string) => list.find((r) => r.id === id)?.cover;

    expect(cover(withPhotos)).toMatchObject({ id: a.id, src: expect.any(String) });
    expect(cover(without)).toBeNull();
  });
});

describe("входящие заявки исполнителя: чей ход в торге", () => {
  it("priceNeeded — торг идёт, а открытой цены нет: свою отозвали; без отклика и при открытой цене — нет", async () => {
    const client = await makeClient();
    const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
    const me = await makeExecutor({ segment: "COMFORT" });
    const row = async () => {
      const r = (await listIncomingRequests(me)).find((x) => x.id === requestId);
      return { priceNeeded: r?.priceNeeded, buyerPriceOpen: r?.buyerPriceOpen };
    };
    expect(await row()).toEqual({ priceNeeded: false, buyerPriceOpen: false });
    const { offerId } = await sendOffer(me, offerInput(requestId, 400_000));
    expect(await row()).toEqual({ priceNeeded: false, buyerPriceOpen: false });
    await withdrawPrice(me, { proposalId: (await openProposal(offerId)).id });
    expect(await row()).toEqual({ priceNeeded: true, buyerPriceOpen: false });
    await proposePrice(client, { offerId, amountKzt: 350_000 });
    expect(await row()).toEqual({ priceNeeded: false, buyerPriceOpen: true });
    // Отклик отозван целиком: торга больше нет, цену никто не ждёт.
    await withdrawOffer(me, { offerId });
    expect(await row()).toEqual({ priceNeeded: false, buyerPriceOpen: false });
  });

  it("сценарий до договора: торга нет вовсе — цену не просим", async () => {
    await withFeature("FEATURE_PRE_CONTRACT_FLOWS", true, async () => {
      const client = await makeClient();
      const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
      const me = await makeExecutor({ segment: "COMFORT" });
      await sendOffer(me, offerInput(requestId, 400_000));
      expect((await listIncomingRequests(me)).find((x) => x.id === requestId)).toMatchObject({ myOfferStatus: "SENT", priceNeeded: false });
    });
  });
});

describe("уведомление о новой заявке", () => {
  it("называет мебель, номер и город: одинаковые «Кухни» различаются", async () => {
    const me = await makeExecutor({ segment: "COMFORT" });
    const id = await makeOpenRequest(await makeClient(), { segment: "COMFORT" });
    const r = await db.request.findUniqueOrThrow({ where: { id }, include: { furnitureType: true } });
    await db.$transaction((tx) => announceToExecutors(tx, r, [me.id]));
    expect(await db.notification.findFirstOrThrow({ where: { userId: me.id, kind: "request.new" } })).toMatchObject({
      title: "Новая заявка",
      body: `Кухня · №${r.number} · Астана`,
    });
  });
});

describe("мои отклики исполнителя", () => {
  it("свои отклики по любым заявкам, новые сверху; чужие не видны", async () => {
    const client = await makeClient();
    const me = await makeExecutor({ segment: "COMFORT" });
    const other = await makeExecutor({ segment: "COMFORT" });
    const first = await makeOpenRequest(client, { segment: "COMFORT" });
    const second = await makeOpenRequest(client, { segment: "COMFORT" });
    await sendOffer(me, offerInput(first, 400_000));
    const { offerId } = await sendOffer(me, offerInput(second, 450_000));
    await sendOffer(other, offerInput(second, 999_000));
    await withdrawOffer(me, { offerId });

    const mine = await listMyOffers(me);

    expect(mine.map((o) => ({ requestId: o.requestId, priceTiyn: o.priceTiyn, status: o.status }))).toEqual([
      { requestId: second, priceTiyn: 450_000_00n, status: "WITHDRAWN" },
      { requestId: first, priceTiyn: 400_000_00n, status: "SENT" },
    ]);
    expect(mine[0]).toMatchObject({ number: expect.any(Number), title: "Кухня", city: "Астана", requestStatus: "OPEN", cover: null, measurement: null });
  });

  it("цена — действующая: после торга, после отзыва и в сделке; встречная цена покупателя — отдельно", async () => {
    const client = await makeClient();
    const me = await makeExecutor({ segment: "COMFORT" });
    const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
    const row = async () => {
      const o = (await listMyOffers(me)).find((x) => x.requestId === requestId);
      return { priceTiyn: o?.priceTiyn, buyerPriceTiyn: o?.buyerPriceTiyn, priceNeeded: o?.priceNeeded };
    };
    const { offerId } = await sendOffer(me, offerInput(requestId, 300_000));
    expect(await row()).toEqual({ priceTiyn: 300_000_00n, buyerPriceTiyn: null, priceNeeded: false });
    await proposePrice(client, { offerId, amountKzt: 250_000 });
    expect(await row()).toEqual({ priceTiyn: 300_000_00n, buyerPriceTiyn: 250_000_00n, priceNeeded: false });
    await proposePrice(me, { offerId, amountKzt: 270_000 });
    expect(await row()).toEqual({ priceTiyn: 270_000_00n, buyerPriceTiyn: null, priceNeeded: false });
    await withdrawPrice(me, { proposalId: (await openProposal(offerId)).id });
    expect(await row()).toEqual({ priceTiyn: 300_000_00n, buyerPriceTiyn: null, priceNeeded: true });
    await proposePrice(client, { offerId, amountKzt: 260_000 });
    await acceptPrice(me, { proposalId: (await openProposal(offerId)).id });
    // Цену назвал покупатель, мастер согласился: в списке — цена сделки, встречной больше нет.
    expect(await row()).toEqual({ priceTiyn: 260_000_00n, buyerPriceTiyn: null, priceNeeded: false });
  });

  it("покупатель предложил мне цену, а принял цену другого мастера: торга больше нет — ни встречной цены, ни просьбы о новой", async () => {
    const client = await makeClient();
    const me = await makeExecutor({ segment: "COMFORT" });
    const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
    const mine = await sendOffer(me, offerInput(requestId, 300_000));
    const chosen = await sendOffer(await makeExecutor({ segment: "COMFORT" }), offerInput(requestId, 280_000));
    await proposePrice(client, { offerId: mine.offerId, amountKzt: 250_000 });
    await acceptPrice(client, { proposalId: (await openProposal(chosen.offerId)).id });
    // Встречная цена в базе так и осталась открытой — живой её делает только открытая заявка.
    expect(await openProposal(mine.offerId)).toMatchObject({ party: "CLIENT" });
    expect(await listMyOffers(me)).toEqual([expect.objectContaining({ status: "DECLINED", priceTiyn: 300_000_00n, buyerPriceTiyn: null, priceNeeded: false })]);
  });

  it("встречная цена видна и у девятого предложения: предела нет", async () => {
    const client = await makeClient();
    const me = await makeExecutor({ segment: "COMFORT" });
    const oldest = await sendOffer(me, offerInput(await makeOpenRequest(client, { segment: "COMFORT" }), 300_000));
    for (let i = 0; i < 8; i += 1) await sendOffer(me, offerInput(await makeOpenRequest(await makeClient(), { segment: "COMFORT" }), 400_000));
    await proposePrice(client, { offerId: oldest.offerId, amountKzt: 280_000 });

    const mine = await listMyOffers(me);

    expect(mine).toHaveLength(9);
    expect(mine.filter((o) => o.buyerPriceTiyn !== null).map((o) => [o.id, o.buyerPriceTiyn])).toEqual([[oldest.offerId, 280_000_00n]]);
  });

  it("сценарий до договора: торга нет — новую цену не просим", async () => {
    await withFeature("FEATURE_PRE_CONTRACT_FLOWS", true, async () => {
      const client = await makeClient();
      const me = await makeExecutor({ segment: "COMFORT" });
      await sendOffer(me, offerInput(await makeOpenRequest(client, { segment: "COMFORT" }), 400_000));
      expect(await listMyOffers(me)).toEqual([expect.objectContaining({ status: "SENT", priceTiyn: 400_000_00n, buyerPriceTiyn: null, priceNeeded: false })]);
    });
  });

  it("отклик с принятой ценой остаётся в списке после того, как заявка закрылась для других", async () => {
    const client = await makeClient();
    const { requestId, executor, dealId } = await makeAccepted(client);

    expect(await listMyOffers(executor)).toEqual([expect.objectContaining({ requestId, status: "ACCEPTED", requestStatus: "CONTRACTING", dealId })]);
  });

  it("заказчику и исполнителю в роли заказчика — отказ", async () => {
    const both = await makeExecutor({ segment: "COMFORT", roles: ["EXECUTOR", "CLIENT"] });
    expect(await code(listMyOffers(await makeClient()))).toBe("FORBIDDEN");
    expect(await code(listMyOffers(actingAs(both, "CLIENT")))).toBe("FORBIDDEN");
  });
});
