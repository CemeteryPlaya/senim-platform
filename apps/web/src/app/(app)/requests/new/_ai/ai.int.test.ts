import { isRedirectError } from "next/dist/client/components/redirect-error";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Segment } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import type { CurrentUser } from "@/modules/identity";
import type { ActionResult } from "@/platform/action";
import { db } from "@/platform/db";
import { makeClient, makeExecutor } from "../../../../../../test/factories";
import { makeRoomPhoto, useAiEnv } from "../../../../../../test/factories/ai";
import { setEnv } from "../../../../../../test/factories/identity";
import { makeDraft, makeFurnitureType } from "../../../../../../test/factories/requests";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop", user: null as CurrentUser | null }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }),
}));
vi.mock("@/app/(app)/_shell/auth", async (original) => ({ ...(await original<object>()), requireBuyer: async () => h.user!, requireV2User: async () => h.user! }));
vi.mock("@/modules/identity", async (original) => {
  const { fail } = await import("@/platform/errors");
  return {
    ...(await original<object>()),
    requireUser: async (...roles: string[]) => {
      if (!h.user) return fail.unauthenticated();
      if (roles.length > 0 && !roles.includes(h.user.role)) return fail.forbidden();
      return h.user;
    },
  };
});

const { default: NewRequestPage } = await import("../page");
const { applyAssistAction, assistAction, requestVisualizationAction } = await import("./actions");

// Помощник ИИ (флаг `ai`) и калькулятор материалов (флаг `materialsCalculator`) в мастере заявки v2. Флаг выключен —
// блоков нет, действия отказывают без записи; включён — блоки на своих шагах и те же функции модулей, что у v1
// (`assistRequest`, `saveDraftStep`, `requestVisualization`, `listVisualizations`, `segmentPriceHints`).

const w = ru.app.requests.wizard;
const a = w.ai;
const TEXT = "Нужна кухня 3,2 м, высота 2,7 м, фасады МДФ эмаль, фурнитура Blum, цвет белый";

async function page(params: Record<string, string>): Promise<string> {
  try {
    return renderToStaticMarkup((await NewRequestPage({ searchParams: Promise.resolve(params) })) as ReactElement);
  } catch (e) {
    if (isRedirectError(e)) return `redirect:${e.digest.split(";")[2]}`;
    throw e;
  }
}

const primaries = (html: string) => html.split("data-primary-action").length - 1;
const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;| /g, " ");

async function run<T>(p: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  return p;
}

beforeEach(async () => {
  h.device = "mobile";
  await useAiEnv({ AI_ENABLED: "false" });
  setEnv({ FEATURE_MATERIALS_CALCULATOR: "false" });
  await db.furnitureType.upsert({ where: { slug: "kitchen" }, create: { slug: "kitchen", name: "Кухня" }, update: {} });
  h.user = await makeClient();
});

describe("флаг ai выключен", () => {
  it("на шагах нет «Опишите своими словами» и иллюстрации; действия отказывают без записи", async () => {
    const draft = await makeDraft(h.user!);
    await makeRoomPhoto(h.user!, draft);
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      expect(await page({ draft, step: "start" })).not.toContain(a.describe.title);
      const room = await page({ draft, step: "room" });
      expect(room).toContain(w.room.title);
      expect(room).not.toContain(a.visual.title);
    }
    expect(await run(assistAction({ requestId: draft, text: TEXT }))).toMatchObject({ ok: false, code: "UNAVAILABLE" });
    const before = await db.request.findUniqueOrThrow({ where: { id: draft } });
    expect(await run(applyAssistAction({ requestId: draft, steps: [{ screen: "style", style: "loft", styleNote: "" }] }))).toMatchObject({ ok: false, code: "UNAVAILABLE" });
    expect((await db.request.findUniqueOrThrow({ where: { id: draft } })).style).toBe(before.style);
    const photo = await db.storedFile.findFirstOrThrow({ where: { requestId: draft } });
    expect(await run(requestVisualizationAction({ requestId: draft, sourceFileId: photo.id, prompt: "" }))).toMatchObject({ ok: false, code: "UNAVAILABLE" });
    expect(await db.visualization.count({ where: { requestId: draft } })).toBe(0);
  });
});

describe("подсказка уровня — без флага (правила вертикали, как SegmentHint v1)", () => {
  it("при выключенном ai видна на шаге «Уровень» по материалам черновика; одна главная; без материалов подсказки нет", async () => {
    const draft = await makeDraft(h.user!);
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const html = await page({ draft, step: "segment" });
      expect(html).toContain(a.segment.title);
      expect(html).toContain(a.segment.why);
      expect(primaries(html)).toBe(1);
    }
    await db.request.update({ where: { id: draft }, data: { details: {} } });
    expect(await page({ draft, step: "segment" })).not.toContain(a.segment.title);
  });
});

describe("флаг ai включён", () => {
  beforeEach(async () => {
    await useAiEnv();
  });

  it("первый шаг черновика — блок помощника под формой; главное действие одно («Дальше»); без черновика блока нет", async () => {
    const draft = await makeDraft(h.user!);
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const html = await page({ draft, step: "start" });
      expect(html).toContain(a.describe.title);
      expect(html).toContain(a.describe.submit);
      expect(primaries(html)).toBe(1);
      expect(html.split("<h1").length - 1).toBe(1);
    }
    expect(await page({})).not.toContain(a.describe.title);
    // Метка «перенесено» в адресе — вместо формы сообщение, шаг открывается заново.
    const applied = await page({ draft, step: "start", assisted: "abc123" });
    expect(applied).toContain(a.describe.applied);
    expect(applied).not.toContain(a.describe.submit);
    expect(await page({ draft, step: "start", assisted: "../bad" })).toContain(a.describe.submit);
  });

  it("«Заполнить поля» → поля на проверку (assistRequest); «Перенести» сохраняет отмеченное шагами модуля, повтор — тот же результат", async () => {
    const draft = await makeDraft(h.user!);
    const res = await run(assistAction({ requestId: draft, text: TEXT }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.draft.furnitureTypeSlug).toBe("kitchen");

    const { assistSteps } = await import("./ai-view");
    const types = await db.furnitureType.findMany({ select: { id: true, slug: true } });
    const steps = assistSteps({ ...res.data.draft, style: "loft" }, types);
    expect(steps.map((s) => s.screen)).toEqual(["type", "style", "size", "materials"]);
    expect(await run(applyAssistAction({ requestId: draft, steps }))).toEqual({ ok: true, data: undefined });
    const saved = await db.request.findUniqueOrThrow({ where: { id: draft } });
    const kitchen = types.find((t) => t.slug === "kitchen")!;
    expect(saved).toMatchObject({ furnitureTypeId: kitchen.id, style: "loft" });
    expect(saved.details).toMatchObject({ widthCm: res.data.draft.details.widthCm, facade: res.data.draft.details.facade });
    expect(await run(applyAssistAction({ requestId: draft, steps }))).toEqual({ ok: true, data: undefined });
    expect(await db.request.findUniqueOrThrow({ where: { id: draft } })).toMatchObject({ style: "loft", details: saved.details });
    // Шаг первого экрана с новыми значениями: выбран стиль, перенесённый помощником.
    expect(await page({ draft, step: "start", assisted: "x1" })).toMatch(/<option value="loft" selected="">/);
  });

  it("чужой черновик — NOT_FOUND без записи; мастер — FORBIDDEN; шаги экранов мастера помощник не сохраняет", async () => {
    const foreign = await makeDraft(await makeClient());
    const step = { screen: "style" as const, style: "loft" as const, styleNote: "" };
    expect(await run(applyAssistAction({ requestId: foreign, steps: [step] }))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect((await db.request.findUniqueOrThrow({ where: { id: foreign } })).style).toBe("modern");
    const own = await makeDraft(h.user!);
    expect(await run(applyAssistAction({ requestId: own, steps: [{ screen: "send" }] }))).toMatchObject({ ok: false, code: "VALIDATION" });
    h.user = await makeExecutor();
    expect(await run(applyAssistAction({ requestId: own, steps: [step] }))).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await run(assistAction({ requestId: own, text: TEXT }))).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("шаг «Уровень» — подсказка по материалам черновика; без материалов подсказки нет", async () => {
    const draft = await makeDraft(h.user!);
    const html = await page({ draft, step: "segment" });
    expect(html).toContain(a.segment.title);
    expect(html).toContain(a.segment.why);
    expect(primaries(html)).toBe(1);
    await db.request.update({ where: { id: draft }, data: { details: {} } });
    expect(await page({ draft, step: "segment" })).not.toContain(a.segment.title);
  });

  it("шаг фото с сохранённым фото — иллюстрация (listVisualizations); заказ иллюстрации — в очередь, остаток меньше; без фото блока нет", async () => {
    const draft = await makeDraft(h.user!);
    expect(await page({ draft, step: "room" })).not.toContain(a.visual.title);
    const photo = await makeRoomPhoto(h.user!, draft);
    const html = await page({ draft, step: "room" });
    expect(html).toContain(a.visual.title);
    expect(plain(html)).toContain(a.visual.remaining(2));
    expect(primaries(html)).toBe(1);
    const res = await run(requestVisualizationAction({ requestId: draft, sourceFileId: photo.id, prompt: "светлая кухня" }));
    expect(res).toMatchObject({ ok: true, data: { status: "QUEUED", prompt: "светлая кухня" } });
    const again = await page({ draft, step: "room" });
    expect(plain(again)).toContain(a.visual.remaining(1));
    expect(again).toContain(a.visual.status.QUEUED);
  });
});

// ─── калькулятор материалов ────────────────────────────────────────────────────────────────────────────────────────

async function kitchenWithBook() {
  const kitchen = await makeFurnitureType("Кухня-калькулятор");
  await db.typicalEstimate.create({
    data: { furnitureTypeId: kitchen.id, productUnit: "lm", typicalWidthCm: 300, typicalHeightCm: 220, markup: 2, perUnit: [{ category: "carcass", unit: "m2", quantity: 3 }] },
  });
  const material = (name: string, priceKzt: number, segments: Segment[]) => db.materialPrice.create({ data: { name, category: "carcass", unit: "m2", priceKzt, segments } });
  await material("ЛДСП эконом", 4_000, ["ECONOMY"]);
  await material("ЛДСП Egger", 6_000, ["COMFORT", "PREMIUM"]);
  return kitchen;
}

describe("флаг materialsCalculator", () => {
  it("выключен — ни строки о цене по материалам, ни вилки «Примерно по материалам»", async () => {
    const kitchen = await kitchenWithBook();
    const draft = await makeDraft(h.user!, { typeId: kitchen.id });
    expect(await page({ draft, step: "start" })).not.toContain(w.start.calculatorHint);
    const segment = plain(await page({ draft, step: "segment" }));
    expect(segment).not.toContain("Примерно по материалам");
    expect(segment).not.toContain(w.segment.materials.note);
  });

  it("включён — строка в размерах и материалах первого шага; на «Уровне» вилка по материалам (segmentPriceHints) и откуда она", async () => {
    setEnv({ FEATURE_MATERIALS_CALCULATOR: "true" });
    const kitchen = await kitchenWithBook();
    const draft = await makeDraft(h.user!, { typeId: kitchen.id });
    const start = await page({ draft, step: "start" });
    expect(start).toContain(w.start.calculatorHint);
    expect(primaries(start)).toBe(1);
    const { segmentPriceHints } = await import("@/modules/requests");
    const saved = await db.request.findUniqueOrThrow({ where: { id: draft } });
    const hints = await segmentPriceHints(kitchen.id, saved.details as Record<string, number>);
    const economy = hints.ECONOMY;
    expect(economy?.source).toBe("materials");
    if (economy?.source !== "materials") return;
    const segment = plain(await page({ draft, step: "segment" }));
    const kzt = (v: number) => formatMoney(BigInt(v) * 100n);
    expect(segment).toContain(w.segment.materials.price(kzt(economy.from), kzt(economy.to)));
    expect(segment).toContain(w.segment.materials.note);
    expect(segment).toContain(w.segment.materials.exact);
    expect(segment).not.toMatch(/исполнител|демо/i);
  });
});
