import { beforeEach, describe, expect, it, vi } from "vitest";
import { testIin } from "@/seed/kz-id";
import { ru } from "@/i18n/ru";
import { sendOffer } from "@/modules/requests";
import { db } from "@/platform/db";
import { makeUser } from "../../../../../test/factories";
import { freshBrowser } from "../../../../../test/factories/identity";
import { makeExecutorWithTerms, makeMeasured, makeOpenRequest, offerInput, openProposal, withPreContractFlows } from "../../../../../test/factories/requests";
import { signInAs } from "../../../../../test/factories/session";
import { identityFake } from "../../../../../test/stubs/identity";

vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);

const offerActions = await import("./offers/[offerId]/actions");
const cardActions = await import("./actions");
const masterActions = await import("../../executor/requests/[id]/actions");

/**
 * ФИО и ИИН покупателя в действиях экрана (спека 2026-12-13, п. 7.2–7.4): плоские поля формы, ошибки — у полей ФИО и ИИН
 * (не «экран устарел», не у суммы, не «шаг изменился»); полный ИИН не возвращается в ответе действия.
 */

beforeEach(() => freshBrowser({ "user-agent": "vitest" }));

const t = ru.identity.clientIdentity;
const buyer = ru.app.offer.identity;
const offerTexts = ru.app.offer.errors;
const IIN = testIin("910220", 5, 18);
/** ИИН так, как его вводят: группами через пробел. */
const IIN_TYPED = `${IIN.slice(0, 6)} ${IIN.slice(6, 9)} ${IIN.slice(9)}`;
const FULL_NAME = "Ахметова Дана";
const REQUIRED_BOTH = { fullName: [t.fullNameRequired], iin: [t.iinRequired] };

async function newBuyer() {
  const client = await makeUser("CLIENT", { identity: false });
  await signInAs(client);
  return client;
}

async function offered() {
  const client = await newBuyer();
  const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
  const executor = await makeExecutorWithTerms("COMFORT");
  const { offerId } = await sendOffer(executor, offerInput(requestId, 500_000));
  await signInAs(client);
  return { client, requestId, executor, offerId, proposalId: (await openProposal(offerId)).id };
}

const failed = (code: string, error: string, fieldErrors?: Record<string, string[]>) =>
  fieldErrors ? { ok: false, code, error, fieldErrors } : expect.objectContaining({ ok: false, code, error });

describe("acceptPriceAction — «Принять цену» с ФИО и ИИН", () => {
  it("без полей у покупателя без данных — IDENTITY_REQUIRED у обоих полей (не «экран устарел»), сделки нет", async () => {
    const { offerId, proposalId, requestId } = await offered();
    expect(await offerActions.acceptPriceAction({ offerId, proposalId })).toEqual(failed("VALIDATION", buyer.required, REQUIRED_BOTH));
    expect(await db.deal.count({ where: { requestId } })).toBe(0);
  });

  it("с ФИО и ИИН (ИИН группами) — сделка; полного ИИН в ответе нет", async () => {
    const { client, offerId, proposalId, requestId } = await offered();
    const res = await offerActions.acceptPriceAction({ offerId, proposalId, fullName: ` ${FULL_NAME} `, iin: IIN_TYPED });
    expect(res).toMatchObject({ ok: true });
    expect(JSON.stringify(res)).not.toContain(IIN);
    expect(await db.deal.count({ where: { requestId } })).toBe(1);
    expect(identityFake.personOf(client.id)).toMatchObject({ fullName: FULL_NAME, iinLast4: IIN.slice(-4) });
  });

  it("zod: ИИН не из 12 цифр — у поля iin (а не identity); пустые поля — «Укажите ФИО» и «Укажите ИИН»", async () => {
    const { offerId, proposalId } = await offered();
    expect(await offerActions.acceptPriceAction({ offerId, proposalId, fullName: FULL_NAME, iin: "12345" })).toMatchObject({ fieldErrors: { iin: [t.iinInvalid] } });
    expect(await offerActions.acceptPriceAction({ offerId, proposalId, fullName: " ", iin: "" })).toMatchObject({ fieldErrors: REQUIRED_BOTH });
    expect(identityFake.calls.filter((c) => c.method === "recordPerson")).toHaveLength(0);
  });

  it("«оба или ни одного»: только ФИО — ошибка у ИИН; только ИИН без записанного ФИО — ошибка у ФИО", async () => {
    const { offerId, proposalId } = await offered();
    expect(await offerActions.acceptPriceAction({ offerId, proposalId, fullName: FULL_NAME })).toMatchObject({ ok: false, fieldErrors: { iin: [t.iinRequired] } });
    expect(await offerActions.acceptPriceAction({ offerId, proposalId, iin: IIN })).toEqual(failed("VALIDATION", buyer.required, { fullName: [t.fullNameRequired] }));
  });

  it("ФИО записано — приходит только ИИН, ФИО берётся из пользователя; сделка создана", async () => {
    const { client, offerId, proposalId, requestId } = await offered();
    await db.user.update({ where: { id: client.id }, data: { fullName: FULL_NAME } });
    expect(await offerActions.acceptPriceAction({ offerId, proposalId })).toEqual(failed("VALIDATION", buyer.required, { iin: [t.iinRequired] }));
    expect(await offerActions.acceptPriceAction({ offerId, proposalId, iin: IIN })).toMatchObject({ ok: true });
    expect(await db.deal.count({ where: { requestId } })).toBe(1);
  });

  it("«ИИН занят» — у поля iin текстом iinTaken, а не «экран устарел»", async () => {
    const first = await offered();
    expect(await offerActions.acceptPriceAction({ offerId: first.offerId, proposalId: first.proposalId, fullName: FULL_NAME, iin: IIN })).toMatchObject({ ok: true });
    const { offerId, proposalId } = await offered();
    expect(await offerActions.acceptPriceAction({ offerId, proposalId, fullName: "Петров Пётр", iin: IIN })).toEqual(failed("CONFLICT", t.iinTaken, { iin: [t.iinTaken] }));
  });

  it("двойной клик с ФИО и ИИН — одна сделка, оба ответа ведут в неё", async () => {
    const { offerId, proposalId, requestId } = await offered();
    const input = { offerId, proposalId, fullName: FULL_NAME, iin: IIN };
    const [a, b] = await Promise.all([offerActions.acceptPriceAction(input), offerActions.acceptPriceAction(input)]);
    expect(a).toMatchObject({ ok: true });
    expect(b).toEqual(a);
    expect(await db.deal.count({ where: { requestId } })).toBe(1);
  });
});

describe("proposePriceAction — своя цена с ФИО и ИИН", () => {
  it("без полей — ошибки у полей ФИО и ИИН, не у суммы; предложения нет", async () => {
    const { offerId } = await offered();
    expect(await offerActions.proposePriceAction({ offerId, amount: "450 000" })).toEqual(failed("VALIDATION", buyer.required, REQUIRED_BOTH));
    expect(await db.priceProposal.count({ where: { offerId, party: "CLIENT" } })).toBe(0);
  });

  it("с полями — запись и предложение; ответ без полного ИИН", async () => {
    const { offerId } = await offered();
    const res = await offerActions.proposePriceAction({ offerId, amount: "450 000", fullName: FULL_NAME, iin: IIN_TYPED });
    expect(res).toMatchObject({ ok: true });
    expect(JSON.stringify(res)).not.toContain(IIN);
    expect(await db.priceProposal.count({ where: { offerId, party: "CLIENT", status: "PROPOSED" } })).toBe(1);
  });

  it("отказ identity (неверный ИИН по контрольной цифре) — у поля iin, а не у суммы", async () => {
    const { offerId } = await offered();
    const bad = IIN.slice(0, 11) + ((Number(IIN[11]) + 1) % 10);
    expect(await offerActions.proposePriceAction({ offerId, amount: "450000", fullName: FULL_NAME, iin: bad })).toEqual(failed("VALIDATION", t.iinInvalid, { iin: [t.iinInvalid] }));
  });

  it("та же цена — по-прежнему у поля суммы (прежний отказ раньше личности)", async () => {
    const { offerId } = await offered();
    expect(await offerActions.proposePriceAction({ offerId, amount: "500000", fullName: FULL_NAME, iin: IIN })).toEqual(
      failed("VALIDATION", offerTexts.sameAmount, { amount: [offerTexts.sameAmount] }),
    );
    expect(identityFake.calls.filter((c) => c.method === "recordPerson")).toHaveLength(0);
  });
});

describe("мастер принимает цену покупателя без ФИО и ИИН", () => {
  it("свой текст мастеру («Покупатель ещё не указал данные для договора»), не «экран устарел»; сделки нет", async () => {
    const { client, executor, offerId, requestId } = await offered();
    await db.priceProposal.updateMany({ where: { offerId, status: "PROPOSED" }, data: { status: "SUPERSEDED" } });
    const own = await db.priceProposal.create({ data: { offerId, authorId: client.id, party: "CLIENT", amountTiyn: 450_000_00n } });
    await signInAs(executor);
    expect(await masterActions.acceptPriceAction({ offerId, proposalId: own.id })).toEqual(failed("CONFLICT", t.clientMissing));
    expect(await db.deal.count({ where: { requestId } })).toBe(0);
  });
});

describe("agreeToOfferAction — согласие на оферту после замера с ФИО и ИИН", () => {
  withPreContractFlows();

  it("без полей — IDENTITY_REQUIRED у полей (не «шаг изменился»); с полями — сделка, ответ без полного ИИН", async () => {
    const client = await newBuyer();
    const m = await makeMeasured(client);
    await signInAs(client);
    expect(await cardActions.agreeToOfferAction({ requestId: m.requestId })).toEqual(failed("VALIDATION", buyer.required, REQUIRED_BOTH));
    expect(await db.deal.count({ where: { requestId: m.requestId } })).toBe(0);
    const res = await cardActions.agreeToOfferAction({ requestId: m.requestId, fullName: FULL_NAME, iin: IIN_TYPED });
    expect(res).toMatchObject({ ok: true });
    expect(JSON.stringify(res)).not.toContain(IIN);
    expect(await db.deal.count({ where: { requestId: m.requestId } })).toBe(1);
  });

  it("«ИИН занят» — у поля iin (CONFLICT не превращается в «шаг изменился»)", async () => {
    const owner = await newBuyer();
    const mo = await makeMeasured(owner);
    await signInAs(owner);
    expect(await cardActions.agreeToOfferAction({ requestId: mo.requestId, fullName: FULL_NAME, iin: IIN })).toMatchObject({ ok: true });
    const client = await newBuyer();
    const m = await makeMeasured(client);
    await signInAs(client);
    expect(await cardActions.agreeToOfferAction({ requestId: m.requestId, fullName: "Петров Пётр", iin: IIN })).toEqual(failed("CONFLICT", t.iinTaken, { iin: [t.iinTaken] }));
  });

  it("zod: только ФИО — ошибка у ИИН; ИИН не из 12 цифр — у поля iin", async () => {
    const client = await newBuyer();
    const m = await makeMeasured(client);
    await signInAs(client);
    expect(await cardActions.agreeToOfferAction({ requestId: m.requestId, fullName: FULL_NAME })).toMatchObject({ fieldErrors: { iin: [t.iinRequired] } });
    expect(await cardActions.agreeToOfferAction({ requestId: m.requestId, fullName: FULL_NAME, iin: "1234" })).toMatchObject({ fieldErrors: { iin: [t.iinInvalid] } });
  });
});
