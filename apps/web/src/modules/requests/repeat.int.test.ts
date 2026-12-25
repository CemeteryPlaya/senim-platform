import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import type { CurrentUser } from "@/modules/identity";
import { addDays, todayAstana } from "@/platform/astana";
import { db } from "@/platform/db";
import { makeClient, makeExecutor, makeOperator } from "../../../test/factories";
import { makeRoomPhoto, useAiEnv } from "../../../test/factories/ai";
import { makePortfolioItem } from "../../../test/factories/companies";
import { makeDraft, makeFurnitureType, makeOpenRequest } from "../../../test/factories/requests";
import { cancelRequest, deleteDraft, getDraft, publishRequest, repeatRequest, saveDraftStep, sendToAll } from "./index";

const code = (c: string, message?: string) => expect.objectContaining({ code: c, ...(message ? { message } : {}) });
const e = ru.requests.errors;
const again = (user: CurrentUser, requestId: string, clientKey: string = randomUUID()) => repeatRequest(user, { requestId, clientKey });

/** Отменённая заявка: отправлена и отменена покупателем. */
async function makeCancelled(client: CurrentUser, opts: Parameters<typeof makeDraft>[1] = {}): Promise<string> {
  const id = await makeOpenRequest(client, opts);
  await cancelRequest(client, { requestId: id });
  return id;
}
async function makeDirect(client: CurrentUser, publicNumber: number): Promise<string> {
  const type = await makeFurnitureType();
  const { requestId } = await saveDraftStep(client, { requestId: null, executor: publicNumber, step: { screen: "start", furnitureTypeId: type.id, customType: null, style: null, advanced: null } });
  await db.request.update({ where: { id: requestId }, data: { segment: "COMFORT", wizardStep: 5 } });
  return requestId;
}
const row = (id: string) => db.request.findUniqueOrThrow({ where: { id } });

beforeAll(() => useAiEnv());

describe("«Отправить заново с изменениями»: repeatRequest", () => {
  it("новый черновик с ответами отменённой заявки на последнем шаге; старая не меняется, запись в журнале", async () => {
    const client = await makeClient();
    const id = await makeCancelled(client, { segment: "PREMIUM" });
    const soon = addDays(todayAstana(), 20);
    await db.request.update({ where: { id }, data: { city: "Караганда", wishes: "Без ручек", desiredDate: new Date(`${soon}T00:00:00Z`), address: "ул. Тайная, 1", wizardStep: 0 } });
    const old = await row(id);

    const { requestId } = await again(client, id);

    const fresh = await row(requestId);
    expect(fresh).toMatchObject({
      clientId: client.id, status: "DRAFT", mode: "TENDER", wizardStep: 4, publishedAt: null, address: null,
      furnitureTypeId: old.furnitureTypeId, style: old.style, details: old.details, segment: "PREMIUM", segmentSuggested: old.segmentSuggested,
      city: "Караганда", wishes: "Без ручек", desiredDate: old.desiredDate,
    });
    expect(await row(id)).toEqual(old);
    const audit = await db.auditEvent.findFirstOrThrow({ where: { action: "request.repeated", entityId: requestId } });
    expect(audit.meta).toMatchObject({ from: id });
    // Черновик готов к отправке: последний шаг и отправка проходят.
    await saveDraftStep(client, { requestId, step: { screen: "send" } });
    await publishRequest(client, { requestId });
    expect((await row(requestId)).status).toBe("OPEN");
  });

  it("чужая — не найдена, не отменённая — конфликт, мастер и оператор не могут", async () => {
    const client = await makeClient();
    const cancelled = await makeCancelled(client);
    await expect(again(await makeClient(), cancelled)).rejects.toThrow(code("NOT_FOUND"));
    await expect(again(await makeExecutor(), cancelled)).rejects.toThrow(code("FORBIDDEN"));
    await expect(again(await makeOperator(), cancelled)).rejects.toThrow(code("FORBIDDEN"));
    for (const id of [await makeDraft(client), await makeOpenRequest(client)]) {
      await expect(again(client, id)).rejects.toThrow(code("CONFLICT", e.repeatOnlyCancelled));
    }
  });

  it("повтор и одновременные вызовы с тем же ключом — один черновик и один набор копий", async () => {
    const client = await makeClient();
    const id = await makeCancelled(client);
    await makeRoomPhoto(client, id);
    const key = randomUUID();
    const [a, b] = await Promise.all([again(client, id, key), again(client, id, key)]);
    const c = await again(client, id, key);
    expect(b.requestId).toBe(a.requestId);
    expect(c.requestId).toBe(a.requestId);
    expect(await db.request.count({ where: { clientId: client.id } })).toBe(2);
    expect(await db.storedFile.count({ where: { requestId: a.requestId } })).toBe(1);
    expect(await db.auditEvent.count({ where: { action: "request.repeated", entityId: a.requestId } })).toBe(1);
  });

  it("прошедшая дата не копируется, сегодняшняя — да; выключенный вид мебели — выбрать заново", async () => {
    const client = await makeClient();
    const type = await makeFurnitureType();
    const id = await makeCancelled(client, { typeId: type.id });
    const setDate = (day: string) => db.request.update({ where: { id }, data: { desiredDate: new Date(`${day}T00:00:00Z`) } });
    await setDate(todayAstana());
    expect((await row((await again(client, id)).requestId)).desiredDate).not.toBeNull();
    await setDate(addDays(todayAstana(), -1));
    await db.furnitureType.update({ where: { id: type.id }, data: { active: false } });
    expect(await row((await again(client, id)).requestId)).toMatchObject({ desiredDate: null, furnitureTypeId: null });
  });

  it("фото помещения — копиями по порядку: только свои и не скрытые; файлы проекта не копируются, старые файлы на месте", async () => {
    const client = await makeClient();
    const id = await makeCancelled(client);
    const photos = [await makeRoomPhoto(client, id), await makeRoomPhoto(client, id), await makeRoomPhoto(client, id)];
    const measurer = await makeRoomPhoto(await makeClient(), id);
    const design = await makeRoomPhoto(client, id);
    await db.storedFile.update({ where: { id: photos[2].id }, data: { hiddenAt: new Date() } });
    await db.storedFile.update({ where: { id: design.id }, data: { purpose: "REQUEST_DESIGN" } });

    const result = await again(client, id);

    const copies = await db.storedFile.findMany({ where: { requestId: result.requestId }, orderBy: { sortOrder: "asc" } });
    expect(copies.map((f) => [f.purpose, f.uploadedById, f.sortOrder])).toEqual([["REQUEST_ROOM", client.id, 0], ["REQUEST_ROOM", client.id, 1]]);
    expect(copies.map((f) => f.storageKey)).not.toContain(photos[0].storageKey);
    expect(result.designLeft).toBe(true);
    expect((await row(result.requestId)).designConfirmedAt).toBeNull();
    const stay = [...photos, measurer, design].map((f) => f.id);
    expect(await db.storedFile.count({ where: { id: { in: stay }, requestId: id } })).toBe(5);
  });

  it("прямая остаётся прямой, пока мастер принимает заявки; иначе — всем, без работы-образца, и об этом сказано", async () => {
    const client = await makeClient();
    const master = await makeExecutor({ segment: "COMFORT" });
    const item = await makePortfolioItem(master);
    const id = await makeDirect(client, master.executor.publicNumber);
    await publishRequest(client, { requestId: id });
    await cancelRequest(client, { requestId: id });
    await db.request.update({ where: { id }, data: { portfolioItemId: item.id } });

    const direct = await again(client, id);
    expect(direct.toAll).toBe(false);
    expect(await row(direct.requestId)).toMatchObject({ mode: "DIRECT", targetExecutorId: master.executor.id, portfolioItemId: item.id });

    await db.executorProfile.update({ where: { id: master.executor.id }, data: { status: "REJECTED" } });
    const open = await again(client, id);
    expect(open.toAll).toBe(true);
    expect(await row(open.requestId)).toMatchObject({ mode: "TENDER", targetExecutorId: null, portfolioItemId: null });
  });

  it("удалённый черновик повторить нельзя: его фото уже нет", async () => {
    const client = await makeClient();
    const id = await makeDraft(client);
    await deleteDraft(client, { requestId: id });
    await expect(again(client, id)).rejects.toThrow(code("CONFLICT", e.repeatOnlyCancelled));
  });

  it("черновик этого ключа удалён или отправлен — конфликт, а не прежний черновик; с новым ключом — новый", async () => {
    const client = await makeClient();
    const id = await makeCancelled(client);
    const deleted = randomUUID();
    await deleteDraft(client, await again(client, id, deleted));
    await expect(again(client, id, deleted)).rejects.toThrow(code("CONFLICT"));
    const sent = randomUUID();
    const { requestId } = await again(client, id, sent);
    await saveDraftStep(client, { requestId, step: { screen: "send" } });
    await publishRequest(client, { requestId });
    await expect(again(client, id, sent)).rejects.toThrow(code("CONFLICT"));
    expect((await row((await again(client, id)).requestId)).status).toBe("DRAFT");
  });

  it("одиннадцатый повтор за сутки — отказ", async () => {
    const client = await makeClient();
    const id = await makeCancelled(client);
    for (let i = 0; i < 10; i++) await again(client, id);
    await expect(again(client, id)).rejects.toThrow(code("RATE_LIMITED", e.repeatRateLimited));
  });
});

describe("«Показать заявку всем мастерам»: sendToAll", () => {
  it("прямой черновик становится заявкой всем; двойное нажатие — один эффект и одна запись", async () => {
    const client = await makeClient();
    const master = await makeExecutor();
    const requestId = await makeDirect(client, master.executor.publicNumber);
    await db.request.update({ where: { id: requestId }, data: { portfolioItemId: (await makePortfolioItem(master)).id } });

    await Promise.all([sendToAll(client, { requestId }), sendToAll(client, { requestId })]);
    await sendToAll(client, { requestId });

    expect(await row(requestId)).toMatchObject({ status: "DRAFT", mode: "TENDER", targetExecutorId: null, portfolioItemId: null });
    expect(await db.auditEvent.count({ where: { action: "request.sent_to_all", entityId: requestId } })).toBe(1);
    expect(await getDraft(client, requestId)).toMatchObject({ target: null, targetLabel: null });
  });

  it("одновременно с отправкой: заявка всем не уходит с уведомлением одному мастеру", async () => {
    const client = await makeClient();
    const master = await makeExecutor({ segment: "COMFORT" });
    for (let i = 0; i < 5; i++) {
      const requestId = await makeDirect(client, master.executor.publicNumber);
      await db.notification.deleteMany({ where: { userId: master.id } });
      await Promise.allSettled([sendToAll(client, { requestId }), publishRequest(client, { requestId })]);
      const { status, mode } = await row(requestId);
      const told = await db.notification.count({ where: { userId: master.id, kind: "request.direct" } });
      expect([["DRAFT", "TENDER", 0], ["OPEN", "TENDER", 0], ["OPEN", "DIRECT", 1]]).toContainEqual([status, mode, told]);
    }
  });

  it("уже отправленная прямая — конфликт, чужая — не найдена", async () => {
    const client = await makeClient();
    const master = await makeExecutor({ segment: "COMFORT" });
    const requestId = await makeDirect(client, master.executor.publicNumber);
    await expect(sendToAll(await makeClient(), { requestId })).rejects.toThrow(code("NOT_FOUND"));
    await publishRequest(client, { requestId });
    await expect(sendToAll(client, { requestId })).rejects.toThrow(code("CONFLICT", e.sendToAllClosed));
    expect(await row(requestId)).toMatchObject({ mode: "DIRECT", targetExecutorId: master.executor.id });
  });
});

describe("«Удалить черновик»: deleteDraft", () => {
  it("черновик отменяется, повтор — успех без второй записи", async () => {
    const client = await makeClient();
    const requestId = await makeDraft(client);
    await Promise.all([deleteDraft(client, { requestId }).catch(() => undefined), deleteDraft(client, { requestId }).catch(() => undefined)]);
    await deleteDraft(client, { requestId });
    expect(await row(requestId)).toMatchObject({ status: "CANCELLED", publishedAt: null });
    expect(await db.auditEvent.count({ where: { action: "request.cancelled", entityId: requestId } })).toBe(1);
  });

  it("отправленную заявку не отменяет (устаревшая вкладка), отменённую после отправки — отказ; чужую — «не найдено»", async () => {
    const client = await makeClient();
    const requestId = await makeOpenRequest(client);
    await expect(deleteDraft(client, { requestId })).rejects.toThrow(code("CONFLICT", e.notDraft));
    expect((await row(requestId)).status).toBe("OPEN");
    await expect(deleteDraft(await makeClient(), { requestId })).rejects.toThrow(code("NOT_FOUND"));
    await cancelRequest(client, { requestId });
    await expect(deleteDraft(client, { requestId })).rejects.toThrow(code("CONFLICT", e.notDraft));
  });
});
