import { isRedirectError } from "next/dist/client/components/redirect-error";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import type { CurrentUser } from "@/modules/identity";
import { completeMeasurement, saveDraftStep, sendOffer, submitProject } from "@/modules/requests";
import type { ActionResult } from "@/platform/action";
import { db } from "@/platform/db";
import { makeClient } from "../../../../../../test/factories";
import { freshBrowser, setEnv } from "../../../../../../test/factories/identity";
import {
  attachRoomPhoto,
  makeChosen,
  makeDraft,
  makeExecutorWithTerms,
  makeFurnitureType,
  makeMeasuring,
  makeOpenRequest,
  offerInput,
  projectInput,
  segmentStep,
  placeStep,
  withFlow,
} from "../../../../../../test/factories/requests";
import { signInAs } from "../../../../../../test/factories/session";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop" }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, refresh() {}, replace() {} }),
}));

const { default: RequestCardPage } = await import("./page");
const { default: OfferPage } = await import("./offers/[offerId]/page");
const { default: NewRequestPage } = await import("../new/page");
const actions = await import("./actions");
const offerActions = await import("./offers/[offerId]/actions");
const wizardActions = await import("../new/actions");

// Доофертные шаги покупателя (флаг preContractFlows) на новых компонентах: каждое действие отправляет через ту же функцию
// модуля requests, что v1, и даёт тот же эффект; повтор — без второго эффекта. Флаг выключен — блоков и действий нет,
// мастер заявки без онлайн-замера.

const t = ru.app.buyerPreContract;
const card = ru.app.requestCard;

const flag = (on: boolean) => setEnv({ FEATURE_PRE_CONTRACT_FLOWS: on ? "true" : undefined });

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  h.device = "mobile";
  flag(true);
});

const render = async (id: string) => renderToStaticMarkup(await RequestCardPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
const offerPage = async (id: string, offerId: string) => renderToStaticMarkup(await OfferPage({ params: Promise.resolve({ id, offerId }) }));
const wizard = async (query: Record<string, string>) => renderToStaticMarkup(await NewRequestPage({ searchParams: Promise.resolve(query) }));
const primaries = (out: string) => [...out.matchAll(/<(?:a|button) [^>]*data-primary-action[^>]*>([\s\S]*?)<\/(?:a|button)>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
const plain = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const audits = (action: string) => db.auditEvent.count({ where: { action } });
/** Слова, которых покупатель не видит (текст фабрики — данные, их нет в этих строках). */
const V1 = /отклик|исполнител(?!ь №|я №)|заказчик|комисси|эскроу|платформ|защита сделки|(^|[^а-яё])договор(?!ит|ён)/i;

/** Покупатель вошёл: почта подтверждена — первые шаги пройдены. */
async function asBuyer(client: CurrentUser) {
  await db.user.update({ where: { id: client.id }, data: { emailVerifiedAt: new Date() } });
  freshBrowser({ "user-agent": "vitest" });
  await signInAs(client);
}

/** Ответ действия или адрес, куда оно увело (redirect). */
async function run<T>(p: Promise<ActionResult<T>>): Promise<{ redirect: string } | ActionResult<T>> {
  try {
    return await p;
  } catch (e) {
    if (!isRedirectError(e)) throw e;
    return { redirect: e.digest.split(";")[2] ?? "" };
  }
}

describe("предложение мастера: «Выбрать и перейти к замеру»", () => {
  it("карточка заявки — предложение действует («Пришло 1 предложение», дальше — замер); экран предложения — выбор главным", async () => {
    const client = await makeClient();
    const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
    const { offerId } = await sendOffer(await makeExecutorWithTerms("COMFORT", "FEE_IF_NO_DEAL", 5_000), offerInput(requestId, 500_000));
    await asBuyer(client);
    const out = await render(requestId);
    expect(out).toContain("Пришло 1 предложение");
    expect(out).toContain(t.offersNext(t.nextStep.measure));
    expect(out).toContain(card.offers.section(1));
    expect(out).toContain(ru.app.preContractFlow.title);
    // Строка предложения — как карточка v1: предварительная цена и условия замера.
    expect(plain(out)).toContain(t.offer.price);
    expect(plain(out)).toContain(plain(t.offer.terms.FEE_IF_NO_DEAL(formatMoney(500_000n))));

    const offer = await offerPage(requestId, offerId);
    expect(primaries(offer)).toEqual([t.offer.choose.label]);
    expect(plain(offer)).toContain(t.offer.price);
    // Условия замера — полным текстом с платой мастера (5 000 ₸ из его профиля).
    expect(plain(offer)).toContain(plain(t.offer.terms.FEE_IF_NO_DEAL(formatMoney(500_000n))));
    expect(plain(offer)).not.toContain(ru.app.offer.now.closed.title);
    expect(plain(offer)).not.toMatch(V1);
  });

  it("выбор — тот же эффект, что v1 (предложение принято, заявка «мастер выбран»); повтор — тот же ответ без второго эффекта", async () => {
    const client = await makeClient();
    const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
    const { offerId } = await sendOffer(await makeExecutorWithTerms("COMFORT"), offerInput(requestId));
    const other = await sendOffer(await makeExecutorWithTerms("COMFORT"), offerInput(requestId, 600_000));
    await asBuyer(client);
    expect((await offerActions.chooseOfferAction({ requestId, offerId })).ok).toBe(true);
    expect((await offerActions.chooseOfferAction({ requestId, offerId })).ok).toBe(true);
    expect(await audits("offer.accepted")).toBe(1);
    expect(await db.request.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: "OFFER_CHOSEN" });
    expect(await db.offer.findUniqueOrThrow({ where: { id: offerId } })).toMatchObject({ status: "ACCEPTED" });
    // Выбрать другого после выбора нельзя — отказ текстом покупателя.
    expect(await offerActions.chooseOfferAction({ requestId, offerId: other.offerId })).toMatchObject({ ok: false, error: t.errors.changed });
    expect(await db.offer.findUniqueOrThrow({ where: { id: other.offerId } })).toMatchObject({ status: "DECLINED" });

    const out = await render(requestId);
    expect(out).toContain(t.now.chosen.title(""));
    expect(primaries(out)).toEqual([card.now.chosen.action]);
    const mine = await offerPage(requestId, offerId);
    expect(plain(mine)).toContain(t.offer.now.chosen.title);
    expect(primaries(mine)).toEqual([t.offer.toRequest]);
  });
});

describe("карточка заявки: замер мастером", () => {
  it("замер назначен — дата и «Сделка не состоится»; отказ — заявка снова открыта, плата записана; повтор — отказ", async () => {
    const client = await makeClient();
    const m = await makeMeasuring(client);
    await asBuyer(client);
    const out = await render(m.requestId);
    expect(out).toContain(t.now.scheduled.title);
    expect(plain(out)).toContain(t.noDeal.action);
    expect(primaries(out)).toEqual([]);
    expect(plain(out)).not.toMatch(V1);

    const input = { measurementId: m.measurementId, result: "" };
    expect((await actions.measurementNoDealAction(input)).ok).toBe(true);
    expect(await actions.measurementNoDealAction(input)).toMatchObject({ ok: false, error: t.errors.changed });
    expect(await audits("measurement.no_deal")).toBe(1);
    expect(await db.request.findUniqueOrThrow({ where: { id: m.requestId } })).toMatchObject({ status: "OPEN" });
    expect(await db.measurement.findUniqueOrThrow({ where: { id: m.measurementId } })).toMatchObject({ status: "NO_DEAL", feeAccrued: 10_000 });
  });

  it("замер выполнен → проект: итоговая цена; «Внести изменения» (короткий — у поля), новая версия, «Утвердить» — один раз; затем согласие — одна сделка", async () => {
    const client = await makeClient();
    const m = await makeMeasuring(client);
    await completeMeasurement(m.executor, { measurementId: m.measurementId, finalPrice: 650_000, result: "Стены ровные" });
    await asBuyer(client);
    let out = await render(m.requestId);
    expect(out).toContain(t.measured.title);
    expect(plain(out)).toContain("Стены ровные");
    expect(out).toContain(t.now.projectWait.title);
    expect(primaries(out)).toEqual([]);

    const { projectId } = await submitProject(m.executor, projectInput(m.offerId, 650_000));
    out = await render(m.requestId);
    expect(out).toContain(t.now.projectReview.title);
    expect(primaries(out)).toEqual([t.project.approve]);
    expect(plain(out)).toContain(t.project.changes.action);

    expect(await actions.requestProjectChangesAction({ projectId, comment: "а" })).toMatchObject({ ok: false, fieldErrors: { comment: [ru.requests.pre.errors.comment] } });
    expect((await actions.requestProjectChangesAction({ projectId, comment: "Добавьте ящики" })).ok).toBe(true);
    expect(await actions.requestProjectChangesAction({ projectId, comment: "Добавьте ящики" })).toMatchObject({ ok: false, error: t.errors.changed });
    expect(await audits("project.changes_requested")).toBe(1);
    out = await render(m.requestId);
    expect(out).toContain(t.now.projectChanges.title);
    expect(plain(out)).toContain("Добавьте ящики");

    const second = await submitProject(m.executor, projectInput(m.offerId, 660_000));
    expect((await actions.approveProjectAction({ projectId: second.projectId })).ok).toBe(true);
    expect((await actions.approveProjectAction({ projectId: second.projectId })).ok).toBe(false);
    expect(await audits("project.approved")).toBe(1);

    out = await render(m.requestId);
    expect(out).toContain(t.now.agree.title);
    expect(primaries(out)).toEqual([t.agree.submit]);
    expect(plain(out)).toContain(t.agree.projectPrice);
    expect(plain(out)).toContain(t.agree.payment);
    expect(plain(out)).not.toMatch(V1);
    // Компьютер: под «Сейчас» сначала главная кнопка шага, затем второстепенное «Сделка не состоится».
    h.device = "desktop";
    const desk = plain(await render(m.requestId));
    expect(desk.indexOf(t.agree.submit)).toBeGreaterThan(-1);
    expect(desk.indexOf(t.agree.submit)).toBeLessThan(desk.indexOf(t.noDeal.action));
    h.device = "mobile";

    const first = await actions.agreeToOfferAction({ requestId: m.requestId });
    expect(first.ok).toBe(true);
    const again = await actions.agreeToOfferAction({ requestId: m.requestId });
    expect(again).toEqual(first);
    const deal = await db.deal.findUniqueOrThrow({ where: { requestId: m.requestId } });
    expect(first.ok && first.data.dealId).toBe(deal.id);
    // Цена оферты — цена утверждённого проекта (как v1): 660 000 ₸.
    expect(deal.priceTiyn).toBe(66_000_000n);
    expect(await db.deal.count({ where: { requestId: m.requestId } })).toBe(1);
    expect(await audits("request.contracting")).toBe(1);
  });
});

describe("карточка заявки: залог за выезд и «оферта до замера»", () => {
  it("залог: «Я внёс залог мастеру напрямую» — отметка один раз; затем ждём мастера, действия нет", async () => {
    await withFlow("MEASURE_DEPOSIT");
    const client = await makeClient();
    const chosen = await makeChosen(client);
    await asBuyer(client);
    let out = await render(chosen.requestId);
    expect(out).toContain(t.now.deposit.title);
    expect(primaries(out)).toEqual([t.deposit.mark]);

    expect((await actions.markDepositPaidAction({ offerId: chosen.offerId })).ok).toBe(true);
    expect(await actions.markDepositPaidAction({ offerId: chosen.offerId })).toMatchObject({ ok: false, error: t.errors.changed });
    expect(await audits("deposit.marked_paid")).toBe(1);
    expect(await db.measureDeposit.findUniqueOrThrow({ where: { offerId: chosen.offerId } })).toMatchObject({ status: "MARKED_PAID" });
    out = await render(chosen.requestId);
    expect(out).toContain(t.now.deposit.marked);
    expect(primaries(out)).toEqual([]);
  });

  it("«оферта до замера»: согласие по цене предложения с допуском; после — проект: «Утвердить» главное, «Открыть сделку» — второстепенно", async () => {
    await withFlow("CONTRACT_FIRST");
    const client = await makeClient();
    const chosen = await makeChosen(client);
    await asBuyer(client);
    let out = await render(chosen.requestId);
    expect(primaries(out)).toEqual([t.agree.submit]);
    expect(plain(out)).toContain(t.agree.offerFirst("", "", "").split("—")[0]?.trim() ?? "");
    // Компьютер: та же одна главная кнопка (под «Сейчас»).
    h.device = "desktop";
    expect(primaries(await render(chosen.requestId))).toEqual([t.agree.submit]);
    h.device = "mobile";
    const agreed = await actions.agreeToOfferAction({ requestId: chosen.requestId });
    expect(agreed.ok).toBe(true);
    const deal = await db.deal.findUniqueOrThrow({ where: { requestId: chosen.requestId } });
    expect(deal.priceTiyn).toBe(50_000_000n);

    await submitProject(chosen.executor, projectInput(chosen.offerId, 520_000));
    out = await render(chosen.requestId);
    expect(out).toContain(card.now.deal.title);
    expect(primaries(out)).toEqual([t.project.approve]);
    expect(out).toContain(`href="/v2/deals/${deal.id}"`);
    expect(plain(out)).toContain(t.project.leadAfterOffer);
  });
});

describe("флаг выключен", () => {
  it("заявка сценария до оферты — без этапов, шагов и выбора; действия шагов модуль не пускает", async () => {
    const client = await makeClient();
    const m = await makeMeasuring(client);
    const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
    const { offerId } = await sendOffer(await makeExecutorWithTerms("COMFORT"), offerInput(requestId));
    await asBuyer(client);
    flag(false);
    const out = await render(m.requestId);
    expect(out).not.toContain(ru.app.preContractFlow.title);
    expect(out).not.toContain(t.now.scheduled.title);
    expect(plain(out)).not.toContain(t.noDeal.action);
    const offer = await offerPage(requestId, offerId);
    expect(primaries(offer)).not.toContain(t.offer.choose.label);

    expect((await actions.measurementNoDealAction({ measurementId: m.measurementId, result: "" })).ok).toBe(false);
    expect((await offerActions.chooseOfferAction({ requestId, offerId })).ok).toBe(false);
    expect(await db.request.findUniqueOrThrow({ where: { id: m.requestId } })).toMatchObject({ status: "MEASURING" });
    expect(await db.request.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: "OPEN" });
  });

  it("мастер заявки — без онлайн-замера даже при сценарии «Онлайн-замер» в настройке", async () => {
    await withFlow("SELF_MEASURE");
    const client = await makeClient();
    await asBuyer(client);
    flag(false);
    expect(await wizard({})).not.toContain(t.wizard.howTitle);
    flag(true);
    expect(await wizard({})).toContain(t.wizard.howTitle);
  });
});

describe("мастер заявки: онлайн-замер", () => {
  it("первый шаг — «Как замерить» и поля размеров без «не знаю»; шаг фото — пояснение про рулетку", async () => {
    await withFlow("SELF_MEASURE");
    const client = await makeClient();
    await asBuyer(client);
    const start = await wizard({});
    expect(start).toContain(t.wizard.howTitle);
    expect(start).toContain(t.wizard.lead);
    expect(start).toContain('name="widthCm"');
    expect(start).not.toContain(ru.app.requests.wizard.start.sizeUnknown);
    const draftId = await makeDraft(client);
    expect(await wizard({ draft: draftId, step: "room" })).toContain(t.wizard.roomLead);
  });

  it("отправка без фото с рулеткой — отказ модуля; с размерами и фото — заявка открыта по сценарию «Онлайн-замер»", async () => {
    await withFlow("SELF_MEASURE");
    const client = await makeClient();
    await asBuyer(client);
    const type = await makeFurnitureType();
    let requestId: string | null = null;
    const steps = [
      { screen: "start" as const, furnitureTypeId: type.id, customType: null, style: null, advanced: { size: { mode: "known" as const, widthCm: 240, heightCm: 260, depthCm: 60 }, facade: "unknown" as const, countertop: "unknown" as const, hardware: "unknown" as const } },
      segmentStep(),
      { screen: "room" as const, photoFileIds: [], description: "" },
      placeStep,
    ];
    for (const step of steps) requestId = (await saveDraftStep(client, { requestId, step })).requestId;
    const id = requestId ?? "";
    const refused = await run(wizardActions.submitRequestAction({ requestId: id }));
    expect(refused).toMatchObject({ ok: false, error: ru.requests.pre.errors.selfMeasureIncomplete });
    expect(await db.request.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "DRAFT" });

    await attachRoomPhoto(id, client.id);
    expect(await run(wizardActions.submitRequestAction({ requestId: id }))).toEqual({ redirect: `/v2/requests/${id}?sent=1` });
    expect(await db.request.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "OPEN", preContractFlow: "SELF_MEASURE" });
    const out = await render(id);
    expect(out).toContain(t.sizes.self);
  });
});
