import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ru } from "@/i18n/ru";
import type { CurrentUser } from "@/modules/identity";
import { agreeToContract, approveProject, markDepositPaid, sendOffer } from "@/modules/requests";
import { db } from "@/platform/db";
import { makeClient, makeOperator, makeUser } from "../../../../../../../test/factories";
import { freshBrowser, setEnv } from "../../../../../../../test/factories/identity";
import {
  inDays,
  makeChosen,
  makeExecutorWithTerms,
  makeMeasuring,
  makeOpenRequest,
  offerInput,
  projectInput,
  withFlow,
} from "../../../../../../../test/factories/requests";
import { signInAs } from "../../../../../../../test/factories/session";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop" }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, refresh() {}, replace() {} }),
}));

const { default: MasterRequestPage } = await import("./page");
const actions = await import("./actions");
const { default: OperatorRequestsPage } = await import("../../../operator/requests/page");
const { default: MyOffersPage } = await import("../../offers/page");
const operatorActions = await import("../../../operator/requests/actions");

// Доофертные шаги мастера и оператора (флаг preContractFlows) на новых компонентах: каждое действие отправляет через ту же
// функцию модуля requests, что v1, и даёт тот же эффект; повтор — отказ модуля без второго эффекта. Флаг выключен —
// блоков нет, действия модуль не пускает.

const t = ru.app.masterPreContract;
const op = ru.requests.pre.operator;

const flag = (on: boolean) => setEnv({ FEATURE_PRE_CONTRACT_FLOWS: on ? "true" : undefined });

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  h.device = "mobile";
  flag(true);
});

const render = async (id: string) => renderToStaticMarkup(await MasterRequestPage({ params: Promise.resolve({ id }) }));
const operatorPage = async () => renderToStaticMarkup((await OperatorRequestsPage({ searchParams: Promise.resolve({}) })) as ReactElement);
const primaries = (out: string) => [...out.matchAll(/<(?:a|button) [^>]*data-primary-action[^>]*>([\s\S]*?)<\/(?:a|button)>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
const plain = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
const audits = (action: string) => db.auditEvent.count({ where: { action } });

/** Мастер вошёл: почта подтверждена — первые шаги пройдены. */
async function asMaster(executor: CurrentUser) {
  await db.user.update({ where: { id: executor.id }, data: { emailVerifiedAt: new Date() } });
  freshBrowser({ "user-agent": "vitest" });
  await signInAs(executor);
}

describe("экран заявки мастера: сценарий «Замер мастером»", () => {
  it("форма предложения — с условиями замера; после отправки — «Предложение отправлено», в v1 не уводит", async () => {
    const client = await makeClient();
    const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
    const executor = await makeExecutorWithTerms("COMFORT", "FEE_IF_NO_DEAL", 5_000);
    await asMaster(executor);
    const form = await render(requestId);
    expect(form).toContain(t.offer.terms);
    expect(form).toContain(ru.app.preContractFlow.title);
    expect(form).toContain('name="fee"');
    expect(primaries(form)).toEqual([ru.app.masterOffer.form.submit]);

    const sent = await actions.sendOfferAction({ requestId, price: "500000", days: "30", warranty: "12", comment: "", terms: "FEE_IF_NO_DEAL", fee: "7000" });
    expect(sent.ok).toBe(true);
    const offer = await db.offer.findFirstOrThrow({ where: { requestId } });
    expect(offer).toMatchObject({ measurementTerms: "FEE_IF_NO_DEAL", measurementFee: 7_000 });
    const out = await render(requestId);
    expect(out).toContain(t.now.sent.title);
    expect(primaries(out)).toEqual([]);
  });

  it("плата за выезд без суммы — ошибка у поля «fee», предложения нет", async () => {
    const client = await makeClient();
    const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
    await asMaster(await makeExecutorWithTerms("COMFORT"));
    const result = await actions.sendOfferAction({ requestId, price: "500000", days: "30", warranty: "12", comment: "", terms: "FEE_IF_NO_DEAL", fee: "" });
    expect(result).toMatchObject({ ok: false, fieldErrors: { fee: [t.offer.feeRequired] } });
    expect(await db.offer.count({ where: { requestId } })).toBe(0);
  });

  it("выбран — «Назначить замер»; назначение — один замер, повтор — отказ без второго", async () => {
    const chosen = await makeChosen(await makeClient());
    await asMaster(chosen.executor);
    const out = await render(chosen.requestId);
    expect(out).toContain(t.now.schedule.title);
    expect(primaries(out)).toEqual([t.schedule.submit]);

    const input = { offerId: chosen.offerId, scheduledAt: inDays(2).toISOString() };
    expect((await actions.scheduleMeasurementAction(input)).ok).toBe(true);
    const again = await actions.scheduleMeasurementAction(input);
    expect(again).toMatchObject({ ok: false, error: t.errors.changed });
    expect(await db.measurement.count({ where: { offerId: chosen.offerId } })).toBe(1);
    expect(await audits("measurement.scheduled")).toBe(1);
  });

  it("замер назначен — «Внести итоговую цену» и «Сделка не состоялась»; итоговая цена — один раз", async () => {
    const m = await makeMeasuring(await makeClient());
    await asMaster(m.executor);
    const out = await render(m.requestId);
    expect(out).toContain(t.now.scheduled.title("").trim().replace(/:$/, ""));
    expect(primaries(out)).toEqual([t.complete.submit]);
    expect(plain(out)).toContain(t.noDeal.action);

    const input = { measurementId: m.measurementId, finalPrice: 650_000, result: "Замер выполнен" };
    expect((await actions.completeMeasurementAction(input)).ok).toBe(true);
    expect((await actions.completeMeasurementAction(input)).ok).toBe(false);
    expect(await db.measurement.findUniqueOrThrow({ where: { id: m.measurementId } })).toMatchObject({ status: "DONE", finalPrice: 650_000 });

    // Шаг проекта: форма с итоговой ценой одной строкой.
    const project = await render(m.requestId);
    expect(project).toContain(t.now.project.title);
    expect(primaries(project)).toEqual([t.project.send]);
  });

  it("«Сделка не состоялась» — заявка снова открыта, плата за выезд записана; повтор — отказ", async () => {
    const m = await makeMeasuring(await makeClient());
    await asMaster(m.executor);
    expect((await actions.measurementNoDealAction({ measurementId: m.measurementId, result: "" })).ok).toBe(true);
    expect((await actions.measurementNoDealAction({ measurementId: m.measurementId, result: "" })).ok).toBe(false);
    expect((await db.request.findUniqueOrThrow({ where: { id: m.requestId } })).status).toBe("OPEN");
    expect(await db.measurement.findUniqueOrThrow({ where: { id: m.measurementId } })).toMatchObject({ status: "NO_DEAL", feeAccrued: 10_000 });
    expect(plain(await render(m.requestId))).toContain(t.now.noDeal.title);
  });

  it("проект: отправка — версия 1; повтор не даёт второй версии; утверждён — ждём согласия покупателя", async () => {
    const client = await makeClient();
    const m = await makeMeasuring(client);
    await asMaster(m.executor);
    await actions.completeMeasurementAction({ measurementId: m.measurementId, finalPrice: 600_000, result: "" });
    const input = projectInput(m.offerId, 600_000);
    const first = await actions.submitProjectAction(input);
    expect(first.ok).toBe(true);
    expect((await actions.submitProjectAction(input)).ok).toBe(false);
    expect(await db.project.count({ where: { offerId: m.offerId } })).toBe(1);
    const sent = await render(m.requestId);
    expect(sent).toContain(t.now.sentProject.title);
    expect(sent).toContain(t.project.status.SUBMITTED);

    const project = await db.project.findFirstOrThrow({ where: { offerId: m.offerId } });
    await approveProject(client, { projectId: project.id });
    const approved = await render(m.requestId);
    expect(approved).toContain(t.now.approved.body);
    expect(primaries(approved)).toEqual([]);

    // Покупатель согласился — сделка; у мастера «Открыть сделку».
    const { dealId } = await agreeToContract(client, { requestId: m.requestId });
    const deal = await render(m.requestId);
    expect(deal).toContain(`href="/v2/deals/${dealId}"`);
    expect(primaries(deal)).toEqual([ru.app.masterOffer.actions.openDeal]);
  });

  it("проект с ошибкой суммы строк — отказ схемы модуля у поля, проекта нет", async () => {
    const m = await makeMeasuring(await makeClient());
    await asMaster(m.executor);
    await actions.completeMeasurementAction({ measurementId: m.measurementId, finalPrice: 600_000, result: "" });
    const result = await actions.submitProjectAction({ ...projectInput(m.offerId, 600_000), totalPrice: 1 });
    expect(result.ok).toBe(false);
    expect(await db.project.count({ where: { offerId: m.offerId } })).toBe(0);
  });

  it("слов v1 («заказчик», «договор», «отклик», «исполнитель») на экране мастера нет", async () => {
    const m = await makeMeasuring(await makeClient());
    await asMaster(m.executor);
    expect(plain(await render(m.requestId))).not.toMatch(/заказчик|договор(?!ит)|отклик|исполнител/i);
  });
});

describe("экран заявки мастера: залог и «оферта до замера»", () => {
  it("залог: ждём отметки покупателя — действия нет; отмечен — «Залог получен», подтверждение — один раз, затем замер", async () => {
    await withFlow("MEASURE_DEPOSIT");
    const client = await makeClient();
    const chosen = await makeChosen(client);
    await asMaster(chosen.executor);
    const waiting = await render(chosen.requestId);
    expect(waiting).toContain(t.now.deposit.title);
    expect(primaries(waiting)).toEqual([]);

    await markDepositPaid(client, { offerId: chosen.offerId });
    const marked = await render(chosen.requestId);
    expect(primaries(marked)).toEqual([t.deposit.confirm]);
    expect((await actions.confirmDepositAction({ offerId: chosen.offerId })).ok).toBe(true);
    expect((await actions.confirmDepositAction({ offerId: chosen.offerId })).ok).toBe(false);
    expect(await db.measureDeposit.findUniqueOrThrow({ where: { offerId: chosen.offerId } })).toMatchObject({ status: "CONFIRMED" });
    expect(primaries(await render(chosen.requestId))).toEqual([t.schedule.submit]);
  });

  it("«оферта до замера»: выбран — ждём согласия покупателя; после оферты — форма проекта и ссылка на сделку", async () => {
    await withFlow("CONTRACT_FIRST");
    const client = await makeClient();
    const chosen = await makeChosen(client);
    await asMaster(chosen.executor);
    const waiting = await render(chosen.requestId);
    expect(waiting).toContain(t.now.offerFirst.title);
    expect(primaries(waiting)).toEqual([]);

    const { dealId } = await agreeToContract(client, { requestId: chosen.requestId });
    const after = await render(chosen.requestId);
    expect(after).toContain(t.now.projectAfterOffer.title);
    expect(primaries(after)).toEqual([t.project.send]);
    expect(after).toContain(`href="/v2/deals/${dealId}"`);
  });
});

describe("раунд 1: сводка предложения, «Мои предложения», отказ «вне допуска»", () => {
  it("на доофертном пути — «Ваше предложение» с предварительной ценой и условиями замера; после замера — итоговая цена", async () => {
    const m = await makeMeasuring(await makeClient());
    await asMaster(m.executor);
    const scheduled = plain(await render(m.requestId));
    expect(scheduled).toContain(t.summary.price);
    expect(scheduled).toContain(t.summary.terms);
    expect(scheduled).toContain(t.summary.termsValue.FEE_IF_NO_DEAL("").split(" ")[0] ?? "");
    await actions.completeMeasurementAction({ measurementId: m.measurementId, finalPrice: 650_000, result: "" });
    expect(plain(await render(m.requestId))).toContain(t.summary.finalPrice);
  });

  it("«Мои предложения»: «Замер назначен» с датой, затем «Замер выполнен»; без флага — «Выбрано»", async () => {
    const m = await makeMeasuring(await makeClient());
    await asMaster(m.executor);
    const myOffers = async () => renderToStaticMarkup(await MyOffersPage({ searchParams: Promise.resolve({}) }));
    expect(await myOffers()).toContain(t.offers.measuring);
    await actions.completeMeasurementAction({ measurementId: m.measurementId, finalPrice: 650_000, result: "" });
    expect(await myOffers()).toContain(t.offers.measured);
    flag(false);
    const off = await myOffers();
    expect(off).not.toContain(t.offers.measured);
    expect(off).toContain(ru.app.masterRequests.offers.status.chosen);
  });

  it("проект вне допуска «оферты до замера» — отказ модуля текстом мастера у поля итога, без «договор»; проекта нет", async () => {
    await withFlow("CONTRACT_FIRST");
    const client = await makeClient();
    const chosen = await makeChosen(client);
    await agreeToContract(client, { requestId: chosen.requestId });
    await asMaster(chosen.executor);
    const result = await actions.submitProjectAction(projectInput(chosen.offerId, 700_000));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const field = result.fieldErrors?.totalPrice?.[0] ?? "";
    expect(field).toBe(result.error);
    expect(field.startsWith(t.errors.outOfTolerance("", "").split("(")[0] ?? "")).toBe(true);
    expect(field).not.toMatch(/договор/i);
    expect(await db.project.count({ where: { offerId: chosen.offerId } })).toBe(0);
    // В допуске — проект принят.
    expect((await actions.submitProjectAction(projectInput(chosen.offerId, 520_000))).ok).toBe(true);
  });
});

describe("флаг preContractFlows выключен", () => {
  it("заявка сценария до оферты — без этапов и условий замера; действия шагов модуль не пускает", async () => {
    const chosen = await makeChosen(await makeClient());
    flag(false);
    await asMaster(chosen.executor);
    const out = await render(chosen.requestId);
    expect(out).not.toContain(ru.app.preContractFlow.title);
    expect(out).not.toContain(t.schedule.submit);
    const result = await actions.scheduleMeasurementAction({ offerId: chosen.offerId, scheduledAt: inDays(2).toISOString() });
    expect(result.ok).toBe(false);
    expect(await db.measurement.count({ where: { offerId: chosen.offerId } })).toBe(0);
  });

  it("у оператора нет разделов замерщика и повторного предложения; назначить замерщика нельзя", async () => {
    flag(false);
    const operator = await makeOperator();
    await signInAs(operator);
    const out = await operatorPage();
    expect(out).not.toContain(op.siteTitle);
    expect(out).not.toContain(op.retryTitle);
    const requestId = await makeOpenRequest(await makeClient());
    const measurer = await makeUser("MEASURER");
    expect((await operatorActions.assignSiteMeasurerAction({ requestId, measurerId: measurer.id })).ok).toBe(false);
  });
});

describe("оператор, заявки: сценарии до оферты", () => {
  it("заявка ждёт замерщика — форма «Назначить»; назначение — один замер, повтор — отказ; после — «Назначен: …»", async () => {
    await withFlow("PLATFORM_MEASURER");
    const requestId = await makeOpenRequest(await makeClient());
    const measurer = await makeUser("MEASURER", "Замерщик Нуржан");
    const operator = await makeOperator();
    await signInAs(operator);
    const before = await operatorPage();
    expect(before).toContain(op.siteTitle);
    expect(before).toContain(op.assign);
    expect(primaries(before)).toEqual([]);

    expect((await operatorActions.assignSiteMeasurerAction({ requestId, measurerId: measurer.id })).ok).toBe(true);
    expect((await operatorActions.assignSiteMeasurerAction({ requestId, measurerId: measurer.id })).ok).toBe(false);
    expect(await db.siteMeasurement.count({ where: { requestId } })).toBe(1);
    expect(await audits("site_measurement.assigned")).toBe(1);
    expect(plain(await operatorPage())).toContain(op.assigned("Замерщик Нуржан"));
  });

  it("после «замера без сделки» — разрешить повторное предложение с причиной; повтор — отказ; мастер может предложить снова", async () => {
    const m = await makeMeasuring(await makeClient());
    await asMaster(m.executor);
    await actions.measurementNoDealAction({ measurementId: m.measurementId, result: "" });
    const operator = await makeOperator();
    freshBrowser({ "user-agent": "vitest" });
    await signInAs(operator);
    const page = await operatorPage();
    expect(page).toContain(op.retryTitle);
    expect(page).toContain(op.retry);

    const executorId = (await db.offer.findUniqueOrThrow({ where: { id: m.offerId } })).executorId;
    const short = await operatorActions.allowOfferRetryAction({ requestId: m.requestId, executorId, reason: "a" });
    expect(short).toMatchObject({ ok: false, fieldErrors: { reason: [expect.any(String)] } });
    const input = { requestId: m.requestId, executorId, reason: "Покупатель попросил вернуть мастера" };
    expect((await operatorActions.allowOfferRetryAction(input)).ok).toBe(true);
    expect((await operatorActions.allowOfferRetryAction(input)).ok).toBe(false);
    expect(await db.offerRetry.count({ where: { requestId: m.requestId } })).toBe(1);
    await expect(sendOffer(m.executor, offerInput(m.requestId))).resolves.toMatchObject({ offerId: expect.any(String) });
  });
});
