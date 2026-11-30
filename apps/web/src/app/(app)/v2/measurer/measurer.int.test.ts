import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ru } from "@/i18n/ru";
import { agreeToContract, assignSiteMeasurer } from "@/modules/requests";
import { db } from "@/platform/db";
import { makeClient, makeOperator, makeUser } from "../../../../../test/factories";
import { freshBrowser, setEnv } from "../../../../../test/factories/identity";
import { makeChosen, makeMeasured, makeMeasuring, makeOpenRequest, withFlow } from "../../../../../test/factories/requests";
import { signInAs } from "../../../../../test/factories/session";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop" }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (importActual) => ({
  ...(await importActual<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined, push: () => undefined }),
}));

const { default: MeasurerPage } = await import("./page");
const { default: SiteVisitPage } = await import("./[id]/page");
const { completeSiteMeasurementAction } = await import("./[id]/actions");
const { default: MasterMeasurementsPage } = await import("../executor/measurements/page");
const { default: DealPage } = await import("../deals/[id]/(card)/page");

// Замеры до оферты (флаг preContractFlows, Фаза 2) на новых компонентах. Флаг выключен — экранов нет (404), включён —
// экраны работают и отправляют то же, что v1: те же функции модуля requests.

const tm = ru.app.measurer;
const tx = ru.app.masterMeasurements;
type Params = Record<string, string>;

const flag = (on: boolean) => setEnv({ FEATURE_PRE_CONTRACT_FLOWS: on ? "true" : undefined });

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  h.device = "mobile";
  flag(false);
});

/** Страница → разметка, адрес перехода или код ответа (`404`). */
async function outcome(page: () => Promise<ReactElement>): Promise<string> {
  try {
    return renderToStaticMarkup(await page());
  } catch (e) {
    const digest = typeof e === "object" && e !== null && "digest" in e ? String((e as { digest: unknown }).digest) : "";
    if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return "404";
    if (digest.startsWith("NEXT_REDIRECT")) return `redirect:${digest.split(";")[2] ?? ""}`;
    throw e;
  }
}

const list = (params: Params = {}) => outcome(() => MeasurerPage({ searchParams: Promise.resolve(params) }));
const visit = (id: string) => outcome(() => SiteVisitPage({ params: Promise.resolve({ id }) }));
const master = (params: Params = {}) => outcome(() => MasterMeasurementsPage({ searchParams: Promise.resolve(params) }));
const card = (id: string) => outcome(() => DealPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
const primaries = (out: string) => out.split("data-primary-action").length - 1;

/** Почта подтверждена — первые шаги пройдены (замерщика они не касаются, покупателя и мастера — да). */
const verified = (id: string) => db.user.update({ where: { id }, data: { emailVerifiedAt: new Date() } });

/** Заявка сценария «Замерщик»: оператор назначил замерщика; возвращает замерщика и замер. */
async function assignedVisit() {
  await withFlow("PLATFORM_MEASURER");
  const client = await makeClient();
  const requestId = await makeOpenRequest(client);
  const measurer = await makeUser("MEASURER", "Замерщик Нуржан");
  await assignSiteMeasurer(await makeOperator(), { requestId, measurerId: measurer.id });
  const sm = await db.siteMeasurement.findUniqueOrThrow({ where: { requestId } });
  return { client, requestId, measurer, siteMeasurementId: sm.id };
}

describe("флаг preContractFlows выключен: экранов замеров нет", () => {
  it("«Мои замеры», замер и «Замеры» мастера — «Страница не найдена» (и гостю, и вошедшему)", async () => {
    expect(await list()).toBe("404");
    expect(await visit("1")).toBe("404");
    expect(await master()).toBe("404");
    await signInAs(await makeUser("MEASURER"));
    expect(await list()).toBe("404");
    expect(await visit("1")).toBe("404");
  });

  it("на карточке сделки этапов заявки нет", async () => {
    flag(true);
    const client = await makeClient();
    const m = await makeMeasured(client);
    const { dealId } = await agreeToContract(client, { requestId: m.requestId });
    await verified(client.id);
    await signInAs(client);
    expect(await card(dealId)).toContain(ru.app.preContractFlow.title);
    flag(false);
    expect(await card(dealId)).not.toContain(ru.app.preContractFlow.title);
  });
});

describe("флаг preContractFlows включён: замерщик", () => {
  beforeEach(() => flag(true));

  it("«Мои замеры»: назначенный замер строкой со ссылкой на экран замера; главной кнопки и «Назад» нет", async () => {
    const { measurer, siteMeasurementId } = await assignedVisit();
    await signInAs(measurer);
    const out = await list();
    expect(out).toContain(`href="/v2/measurer/${siteMeasurementId}"`);
    expect(out).toContain(tm.list.chip(tm.list.chips.assigned, 1));
    expect(out).toContain(`>${tm.list.title}</h1>`);
    expect(primaries(out)).toBe(0);
    expect(out).not.toContain(ru.app.kit.back);
  });

  it("пусто — обучающий экран", async () => {
    await signInAs(await makeUser("MEASURER"));
    expect(await list()).toContain(tm.list.empty.title);
  });

  it("экран замера: что в заявке, форма и одно главное действие; «Назад» — «Мои замеры»; чужой замер — 404", async () => {
    const { measurer, siteMeasurementId } = await assignedVisit();
    await signInAs(measurer);
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const out = await visit(siteMeasurementId);
      expect(out).toContain(tm.visit.request);
      for (const name of ["widthCm", "heightCm", "depthCm", "notes"]) expect(out).toContain(`name="${name}"`);
      expect(out).toContain(tm.visit.submit);
      expect(primaries(out)).toBe(1);
      expect(out).toContain('href="/v2/measurer"');
      expect((out.match(/<h1/g) ?? []).length).toBe(1);
    }
    freshBrowser({ "user-agent": "vitest" });
    await signInAs(await makeUser("MEASURER", "Другой замерщик"));
    expect(await visit(siteMeasurementId)).toBe("404");
  });

  it("отправка — та же функция модуля, что в v1: замер выполнен, заявка открыта мастерам; повтор второго эффекта не даёт", async () => {
    const { measurer, siteMeasurementId, requestId } = await assignedVisit();
    await signInAs(measurer);
    const input = { siteMeasurementId, widthCm: 320, heightCm: 260, depthCm: null, notes: "Труба в углу", photoFileIds: [] };
    expect(await completeSiteMeasurementAction(input)).toEqual({ ok: true, data: undefined });
    expect(await db.siteMeasurement.findUniqueOrThrow({ where: { id: siteMeasurementId } })).toMatchObject({ status: "DONE", widthCm: 320, heightCm: 260, notes: "Труба в углу" });
    expect((await db.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("OPEN");
    expect(await db.auditEvent.count({ where: { action: "site_measurement.done" } })).toBe(1);

    const again = await completeSiteMeasurementAction(input);
    expect(again.ok).toBe(false);
    expect(await db.auditEvent.count({ where: { action: "site_measurement.done" } })).toBe(1);

    // После отправки — итог замера, формы и главного действия нет.
    const out = await visit(siteMeasurementId);
    expect(out).toContain(tm.visit.done.title);
    expect(out).toContain(ru.requests.facts.sizeValue(320, 260));
    expect(out).not.toContain('name="widthCm"');
    expect(primaries(out)).toBe(0);
    expect(await list({ show: "done" })).toContain(tm.list.chip(tm.list.chips.done, 1));
  });

  it("ввод проверяет схема модуля: размер вне диапазона — ошибка у поля, замер не меняется", async () => {
    const { measurer, siteMeasurementId } = await assignedVisit();
    await signInAs(measurer);
    const result = await completeSiteMeasurementAction({ siteMeasurementId, widthCm: 5, heightCm: 260, depthCm: null, notes: "", photoFileIds: [] });
    expect(result).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { widthCm: [ru.requests.validation.size] } });
    expect((await db.siteMeasurement.findUniqueOrThrow({ where: { id: siteMeasurementId } })).status).toBe("ASSIGNED");
  });

  it("другой роли экран замерщика недоступен: покупатель уходит в свой дом", async () => {
    const client = await makeClient();
    await verified(client.id);
    await signInAs(client);
    expect(await list()).toBe("redirect:/v2");
  });
});

describe("флаг preContractFlows включён: «Замеры» мастера", () => {
  beforeEach(() => flag(true));

  it("выбранное предложение без выезда — «Назначьте замер» со ссылкой на заявку; назначенный выезд — в «Предстоящих»", async () => {
    const chosen = await makeChosen(await makeClient());
    await verified(chosen.executor.id);
    await signInAs(chosen.executor);
    const waiting = await master();
    expect(waiting).toContain(tx.awaiting.title);
    expect(waiting).toContain(`href="/v2/executor/requests/${chosen.requestId}"`);
    expect(waiting).toContain(tx.list.empty.title);
    expect(waiting).toContain('href="/v2"');
    expect(primaries(waiting)).toBe(0);

    const measuring = await makeMeasuring(await makeClient());
    await verified(measuring.executor.id);
    freshBrowser({ "user-agent": "vitest" });
    await signInAs(measuring.executor);
    const out = await master();
    expect(out).not.toContain(tx.awaiting.title);
    expect(out).toContain(tx.list.chip(tx.list.chips.upcoming, 1));
    expect(out).toContain(`href="/v2/executor/requests/${measuring.requestId}"`);
  });

  it("на карточке сделки сценария до оферты — этапы заявки, пока оферта не исполняется", async () => {
    const client = await makeClient();
    const m = await makeMeasured(client);
    const { dealId } = await agreeToContract(client, { requestId: m.requestId });
    await verified(m.executor.id);
    await signInAs(m.executor);
    const out = await card(dealId);
    expect(out).toContain(ru.app.preContractFlow.title);
    expect(out).toContain(ru.app.preContractFlow.steps.contract);
  });
});
