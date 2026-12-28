import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { MASK } from "@/modules/companies";
import type { CurrentUser } from "@/modules/identity";
import { db } from "@/platform/db";
import { actingAs, makeClient, makeExecutor } from "../../../test/factories";
import { makePortfolioItem } from "../../../test/factories/companies";
import { makeFurnitureType, placeStep, segmentStep } from "../../../test/factories/requests";
import {
  executorTarget,
  getDraft,
  getIncomingRequest,
  likeTarget,
  listIncomingRequests,
  publishRequest,
  saveDraftStep,
  type StepInput,
} from "./index";

/**
 * Прямая заявка мастеру по публичному номеру (`/requests/new?executor=<номер>`, профиль мастера): черновик адресуется
 * мастеру так же, как при «Хочу похожее», только без работы. Те же проверки: мастер подтверждён и не заблокирован, себе
 * адресовать нельзя, несуществующий номер — «не найдено».
 */

const code = (c: string) => expect.objectContaining({ code: c });

/** Все экраны мастера; первый — с номером мастера (или работой). */
async function fillDraft(client: CurrentUser, target: { executor?: number; like?: string; typeId?: string }): Promise<string> {
  // Тип работы — тот же, что у работы: фабрики типов companies и requests ведут свои счётчики и совпали бы по slug.
  const type = target.typeId ? { id: target.typeId } : await makeFurnitureType();
  const steps: StepInput[] = [
    { screen: "start", furnitureTypeId: type.id, customType: null, style: "modern", advanced: null },
    segmentStep("COMFORT"),
    { screen: "room", photoFileIds: [], description: "" },
    placeStep,
    { screen: "send" },
  ];
  let requestId: string | null = null;
  for (const step of steps) {
    const first: boolean = requestId === null;
    const saved: { requestId: string } = await saveDraftStep(client, {
      requestId,
      like: first ? (target.like ?? null) : null,
      executor: first ? (target.executor ?? null) : null,
      step,
    });
    requestId = saved.requestId;
  }
  return requestId!;
}

describe("прямая заявка по номеру мастера", () => {
  it("черновик адресован мастеру без привязки к работе; после отправки заявку видит только он", async () => {
    const client = await makeClient();
    const target = await makeExecutor({ segment: "COMFORT" });
    const other = await makeExecutor({ segment: "COMFORT" });

    const requestId = await fillDraft(client, { executor: target.executor.publicNumber });

    expect(await db.request.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({
      mode: "DIRECT",
      targetExecutorId: target.executor.id,
      portfolioItemId: null,
    });
    expect((await getDraft(client, requestId)).target).toEqual({ publicNumber: target.executor.publicNumber, segment: "COMFORT", city: "Астана", furniture: [] });

    // Указал один вид, а показал работой другой — делает оба: предупреждать о «нет такой мебели» по ним нельзя.
    const kitchen = await makeFurnitureType();
    const shown = await makeFurnitureType();
    await makePortfolioItem(target, { furnitureTypeId: shown.id });
    await db.executorProfile.update({ where: { id: target.executor.id }, data: { specializations: { connect: { id: kitchen.id } } } });
    const furniture = (await getDraft(client, requestId)).target?.furniture.map((f) => f.id);
    expect(furniture?.sort()).toEqual([kitchen.id, shown.id].sort());

    await publishRequest(client, { requestId });

    expect((await listIncomingRequests(target)).map((r) => r.id)).toContain(requestId);
    expect((await listIncomingRequests(other)).map((r) => r.id)).not.toContain(requestId);
    await expect(getIncomingRequest(other, requestId)).rejects.toThrow(code("NOT_FOUND"));
    const notified = await db.notification.findMany({ where: { kind: "request.direct" }, select: { userId: true } });
    expect(notified.map((n) => n.userId)).toEqual([target.id]);
  });

  it("город мастера на шаге «Город и срок» — без контактов: поле свободное, а читает его покупатель", async () => {
    const client = await makeClient();
    const target = await makeExecutor({ segment: "COMFORT" });
    await db.executorProfile.update({ where: { id: target.executor.id }, data: { city: "Алматы 8 701 234 56 78" } });
    const requestId = await fillDraft(client, { executor: target.executor.publicNumber });
    expect((await getDraft(client, requestId)).target?.city).toBe(`Алматы ${MASK}`);
  });

  it("executorTarget отдаёт номер и уровень мастера, без имени", async () => {
    const client = await makeClient();
    const target = await makeExecutor({ segment: "PREMIUM", legalName: "ИП Секретный" });

    const view = await executorTarget(target.executor.publicNumber, client);

    expect(view).toEqual({ publicNumber: target.executor.publicNumber, segment: "PREMIUM", label: ru.common.executorLabel(target.executor.publicNumber) });
    expect(JSON.stringify(view)).not.toContain("Секретный");
  });

  it("подпись мастера — та же, что у черновика и «Хочу похожее» (режим показа имени)", async () => {
    const client = await makeClient();
    const target = await makeExecutor();
    const item = await makePortfolioItem(target);
    const requestId = await fillDraft(client, { executor: target.executor.publicNumber, typeId: item.furnitureTypeId });

    const label = (await executorTarget(target.executor.publicNumber, client)).label;
    expect((await getDraft(client, requestId)).targetLabel).toBe(label);
    expect((await likeTarget(item.id, client)).executor.label).toBe(label);
  });

  it.each(["executor", "like"] as const)(
    "мастер заблокирован после создания черновика (%s) — отправка отказывает «не принимает заявки», уведомления нет",
    async (by) => {
      const client = await makeClient();
      const target = await makeExecutor();
      const item = await makePortfolioItem(target);
      const requestId = await fillDraft(client, { typeId: item.furnitureTypeId, ...(by === "executor" ? { executor: target.executor.publicNumber } : { like: item.id }) });
      await db.user.update({ where: { id: target.id }, data: { blockedAt: new Date() } });

      await expect(publishRequest(client, { requestId })).rejects.toMatchObject({ code: "CONFLICT", message: ru.requests.errors.targetUnavailable });
      expect((await db.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("DRAFT");
      expect(await db.notification.count({ where: { userId: target.id } })).toBe(0);
    },
  );

  it("заблокированный мастер уровня не получает и общую заявку", async () => {
    const client = await makeClient();
    const active = await makeExecutor({ segment: "COMFORT" });
    const blocked = await makeExecutor({ segment: "COMFORT" });
    await db.user.update({ where: { id: blocked.id }, data: { blockedAt: new Date() } });
    const requestId = await fillDraft(client, {});

    await publishRequest(client, { requestId });

    const notified = await db.notification.findMany({ where: { kind: "request.new" }, select: { userId: true } });
    expect(notified.map((n) => n.userId)).toEqual([active.id]);
  });

  it("несуществующий номер, неподтверждённый и заблокированный мастер — не найдено; заявка не создаётся", async () => {
    const client = await makeClient();
    const rejected = await makeExecutor({ status: "REJECTED" });
    const pending = await makeExecutor({ status: "PENDING" });
    const blocked = await makeExecutor();
    await db.user.update({ where: { id: blocked.id }, data: { blockedAt: new Date() } });
    const missing = (await db.executorProfile.aggregate({ _max: { publicNumber: true } }))._max.publicNumber! + 1000;

    for (const n of [missing, rejected.executor.publicNumber, pending.executor.publicNumber, blocked.executor.publicNumber]) {
      await expect(executorTarget(n, client)).rejects.toThrow(code("NOT_FOUND"));
      await expect(fillDraft(client, { executor: n })).rejects.toThrow(code("NOT_FOUND"));
    }
    expect(await db.request.count({ where: { clientId: client.id } })).toBe(0);
  });

  it("свой номер (тот же человек в роли заказчика) — не найдено, как своя работа", async () => {
    const executor = await makeExecutor({ segment: "COMFORT", roles: ["EXECUTOR", "CLIENT"] });
    const me = actingAs(executor, "CLIENT");

    await expect(executorTarget(executor.executor.publicNumber, me)).rejects.toThrow(code("NOT_FOUND"));
    // Мастер в деле заявок не заводит вовсе (ADR-023); после отказа заводит, но не себе.
    await expect(fillDraft(me, { executor: executor.executor.publicNumber })).rejects.toThrow(code("FORBIDDEN"));
    await db.executorProfile.update({ where: { id: executor.executor.id }, data: { status: "REJECTED" } });
    await expect(fillDraft(me, { executor: executor.executor.publicNumber })).rejects.toThrow(code("NOT_FOUND"));
    await db.executorProfile.update({ where: { id: executor.executor.id }, data: { status: "APPROVED" } });
    expect(await db.request.count({ where: { clientId: me.id } })).toBe(0);
    // Другой заказчик того же мастера выбирает как обычно.
    await expect(executorTarget(executor.executor.publicNumber, await makeClient())).resolves.toMatchObject({ publicNumber: executor.executor.publicNumber });
  });

  it("номер мастера и работа вместе — ошибка ввода; номер на уже созданном черновике ничего не меняет", async () => {
    const client = await makeClient();
    const target = await makeExecutor();
    const item = await makePortfolioItem(target);

    await expect(fillDraft(client, { executor: target.executor.publicNumber, like: item.id, typeId: item.furnitureTypeId })).rejects.toThrow(code("VALIDATION"));
    expect(await db.request.count({ where: { clientId: client.id } })).toBe(0);

    const tender = await fillDraft(client, { typeId: item.furnitureTypeId });
    await saveDraftStep(client, { requestId: tender, executor: target.executor.publicNumber, step: segmentStep("ECONOMY") });
    expect(await db.request.findUniqueOrThrow({ where: { id: tender } })).toMatchObject({ mode: "TENDER", targetExecutorId: null });
  });

  it("«Хочу похожее» работает как прежде: прямой запрос с привязкой к работе", async () => {
    const client = await makeClient();
    const target = await makeExecutor();
    const item = await makePortfolioItem(target);

    await expect(likeTarget(item.id, client)).resolves.toMatchObject({ id: item.id });
    const requestId = await fillDraft(client, { like: item.id, typeId: item.furnitureTypeId });

    expect(await db.request.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({
      mode: "DIRECT",
      targetExecutorId: target.executor.id,
      portfolioItemId: item.id,
    });
  });
});
