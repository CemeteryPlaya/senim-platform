import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { Segment } from "@/generated/prisma/enums";
import { executorDisplayOf, findAddressableExecutor, findLikeablePortfolioItem, furnitureMadeBy, maskContacts } from "@/modules/companies";
import { attachFiles } from "@/modules/files";
import type { CurrentUser } from "@/modules/identity";
import { notify } from "@/modules/notifications";
import { ru } from "@/i18n/ru";
import { isPastDay } from "@/platform/astana";
import { db, isUniqueViolation, transaction, type Db, type Tx } from "@/platform/db";
import { expectOneUpdated, fail } from "@/platform/errors";
import type { JobHandler } from "@/platform/jobs";
import { hitRateLimit } from "@/platform/rate-limit";
import { suggestSegment } from "@/verticals/furniture";
import { auditByUser, links, loadOwnRequest, requestTitle, requireClient, requireOrderer, type RequestWithType } from "./access";
import { roomPhotos } from "./adapters";
import { coverPhoto, coversOf } from "./covers";
import { designWithHidden } from "./design-files";
import { announceToExecutors, executorRecipients } from "./announce";
import { newRequestPath } from "./flow-setting";
import { flowRules, pathOf, selfMeasureComplete, TZ_PATH, type RequestPath } from "./flows";
import { notifyOperatorsSiteMeasure } from "./site-measurements";
import { preContractView } from "./pre-contract";
import {
  applyStep,
  parseDetails,
  screenIndex,
  segmentInputOf,
  WIZARD_SCREENS,
  type SaveDraftInput,
  type StepInput,
} from "./schema";
import { MEASUREMENT_TRANSITIONS, OFFER_TRANSITIONS, REQUEST_TRANSITIONS, transition } from "./transitions";

const e = ru.requests.errors;
const n = ru.requests.notify;

/** Отправка дорога: прямая заявка — платная SMS мастеру, открытая — уведомление каждому мастеру уровня. */
const PUBLISH_RATE = { limit: 10, windowSec: 86_400 };

/** Поля заявки, которые меняет шаг мастера (кроме details). */
async function typeFields(tx: Tx, step: { furnitureTypeId: string | null; customType: string | null }) {
  if (step.furnitureTypeId) {
    const known = await tx.furnitureType.findFirst({ where: { id: step.furnitureTypeId, active: true }, select: { id: true } });
    if (!known) fail.validation(e.unknownType);
  }
  return { furnitureTypeId: step.furnitureTypeId, customType: step.customType || null };
}

async function fieldsOf(tx: Tx, step: StepInput): Promise<Prisma.RequestUpdateManyMutationInput & { furnitureTypeId?: string | null }> {
  switch (step.screen) {
    case "start":
      return { ...(await typeFields(tx, step)), style: step.style };
    case "type":
      return typeFields(tx, step);
    case "style":
      return { style: step.style };
    case "segment":
      return { segment: step.segment };
    case "place":
      // Только город и дата (ADR-016): адрес и точку указывает покупатель в сделке, район и ЖК не пишутся.
      return { city: step.city, desiredDate: step.desiredDate ? new Date(`${step.desiredDate}T00:00:00Z`) : null };
    case "room":
    case "size":
    case "materials":
    case "send":
      return {};
  }
}

/**
 * Файлы заявки одного назначения: к заявке прикреплены ровно выбранные. Убранные открепляются, новые прикрепляет
 * files.attachFiles (только свои, ещё не прикреплённые, этого назначения). У фото помещения и дизайн-проекта один
 * владелец (requestId) — без purpose attachFiles принял бы файл любого из них.
 */
async function linkRequestFiles(tx: Tx, user: CurrentUser, requestId: string, purpose: "REQUEST_ROOM" | "REQUEST_DESIGN", fileIds: string[]) {
  await tx.storedFile.updateMany({ where: { requestId, purpose, id: { notIn: fileIds } }, data: { requestId: null } });
  const attached = new Set((await tx.storedFile.findMany({ where: { requestId, purpose }, select: { id: true } })).map((f) => f.id));
  const fresh = fileIds.filter((id) => !attached.has(id));
  if (fresh.length > 0) await attachFiles(tx, { fileIds: fresh, uploadedById: user.id, owner: { requestId }, purpose });
}

/** Фото помещения (REQUEST_ROOM). */
const linkRoomPhotos = (tx: Tx, user: CurrentUser, requestId: string, fileIds: string[]) => linkRequestFiles(tx, user, requestId, "REQUEST_ROOM", fileIds);

/** Свой дизайн-проект покупателя (REQUEST_DESIGN): фото или PDF. */
const linkDesignFiles = (tx: Tx, user: CurrentUser, requestId: string, fileIds: string[]) => linkRequestFiles(tx, user, requestId, "REQUEST_DESIGN", fileIds);

/**
 * Отметка «убрал из файлов контакты»: файлы проекта есть — время первой отметки (повтор его не сдвигает), нет — сброс.
 * Схема требует отметку при файлах; повтор — на случай вызова модуля мимо неё.
 */
function designConfirmedAtOf(r: { designConfirmedAt: Date | null }, designFileIds: string[], confirmed: boolean | undefined): Date | null {
  if (designFileIds.length === 0) return null;
  if (confirmed !== true) {
    const message = ru.requests.validation.designContactsRequired;
    return fail.validation(message, { fieldErrors: { designContactsConfirmed: [message] } });
  }
  return r.designConfirmedAt ?? new Date();
}

const masked = (text: string) => maskContacts(text).text;

/**
 * Свободный текст заявки видят все мастера сегмента до отклика — контакты в нём маскируются при сохранении
 * (как тексты мастера): «свой тип», пожелания к стилю, описание, цвет, город. Исходный текст не хранится.
 */
function maskStepTexts(step: StepInput): StepInput {
  switch (step.screen) {
    case "start":
    case "type":
      return { ...step, customType: step.customType === null ? null : masked(step.customType) };
    case "style":
      return { ...step, styleNote: masked(step.styleNote) };
    case "room":
      return { ...step, description: masked(step.description) };
    case "materials":
      return { ...step, color: masked(step.color), description: masked(step.description) };
    case "place":
      return { ...step, city: masked(step.city) };
    case "segment":
    case "size":
    case "send":
      return step;
  }
}

/**
 * Новый черновик: тендер, прямой запрос по работе (`like`, «Хочу похожее») или прямой запрос мастеру по его публичному
 * номеру (`executor`, профиль мастера). Мастер прямого запроса — по одному правилу видимости (подтверждён, не заблокирован,
 * не сам заказчик); нет такого — NOT_FOUND, как у несуществующей работы.
 */
/** Заявка этого покупателя, созданная с тем же ключом повтора (первый шаг, «Отправить заново»); нет — null. */
export async function findDraftByKey(tx: Db, user: CurrentUser, clientKey: string): Promise<RequestWithType | null> {
  return tx.request.findUnique({ where: { clientId_clientKey: { clientId: user.id, clientKey } }, include: { furnitureType: { select: { name: true } } } });
}

async function createDraft(
  tx: Tx,
  user: CurrentUser,
  like: string | null | undefined,
  executor: number | null | undefined,
  clientKey: string | undefined,
): Promise<RequestWithType> {
  if (like && executor) fail.validation(ru.common.errors.invalid);
  const item = like ? await findLikeablePortfolioItem(tx, like, user.id) : null;
  if (like && !item) fail.notFound(e.portfolioNotFound);
  const target = executor ? await findAddressableExecutor(tx, executor, user.id) : null;
  if (executor && !target) fail.notFound(ru.companies.errors.executorNotFound);
  const targetExecutorId = item?.executorId ?? target?.id;
  const r = await tx.request.create({
    data: {
      clientId: user.id,
      clientKey,
      mode: targetExecutorId ? "DIRECT" : "TENDER",
      targetExecutorId,
      portfolioItemId: item?.id,
      style: item?.style,
    },
    include: { furnitureType: { select: { name: true } } },
  });
  await auditByUser(tx, user, r.id, {
    action: "request.created",
    entity: { type: "request", id: r.id },
    after: { status: "DRAFT", mode: r.mode },
  });
  return r;
}

/**
 * Сохраняет экран мастера. Первый экран без requestId создаёт черновик (с `like` — прямой запрос).
 * Прогресс мастера не откатывается, если заказчик вернулся на ранний шаг.
 */
export async function saveDraftStep(user: CurrentUser, input: SaveDraftInput): Promise<{ requestId: string; wizardStep: number }> {
  requireClient(user);
  try {
    return await saveDraftStepOnce(user, input);
  } catch (e) {
    // Тот же первый шаг с тем же ключом пришёл одновременно: черновик уже создал соседний запрос — сохраняем шаг в него.
    if (!input.requestId && input.clientKey && isUniqueViolation(e)) return saveDraftStepOnce(user, input);
    throw e;
  }
}

async function saveDraftStepOnce(user: CurrentUser, input: SaveDraftInput): Promise<{ requestId: string; wizardStep: number }> {
  const step = maskStepTexts(input.step);
  return transaction(async (tx) => {
    await requireOrderer(tx, user);
    let r: RequestWithType;
    if (input.requestId) {
      r = await loadOwnRequest(tx, user, input.requestId);
    } else {
      if (step.screen !== "start" && step.screen !== "type") fail.validation(e.startFromFirst);
      // Повтор первого шага с тем же ключом (обрыв связи после записи) — тот же черновик.
      const again = input.clientKey ? await findDraftByKey(tx, user, input.clientKey) : null;
      r = again ?? (await createDraft(tx, user, input.like, input.executor, input.clientKey));
    }
    if (r.status !== "DRAFT") fail.conflict(e.notDraft);

    const details = applyStep(parseDetails(r.details), step);
    const wizardStep = Math.max(r.wizardStep, screenIndex(step.screen) + 1);
    // Шаг room без полей проекта (форма v1) файлы проекта и отметку не трогает.
    const designFileIds = step.screen === "room" ? step.designFileIds : undefined;
    const design = designFileIds && step.screen === "room" ? { designConfirmedAt: designConfirmedAtOf(r, designFileIds, step.designContactsConfirmed) } : {};
    const updated = await tx.request.updateMany({
      where: { id: r.id, status: "DRAFT" },
      data: {
        ...(await fieldsOf(tx, step)),
        ...design,
        details,
        segmentSuggested: suggestSegment(segmentInputOf(details)).segment,
        wizardStep,
      },
    });
    expectOneUpdated(updated);
    if (step.screen === "room") await linkRoomPhotos(tx, user, r.id, step.photoFileIds);
    if (designFileIds) await linkDesignFiles(tx, user, r.id, designFileIds);

    // Аудит фиксирует и отметку «убрал контакты»: без файлов проекта её нет (схема требует её только вместе с файлами).
    const designMeta = designFileIds ? { designFiles: designFileIds.length, ...(designFileIds.length > 0 ? { designContactsConfirmed: true } : {}) } : {};
    await auditByUser(tx, user, r.id, { action: "request.draft_saved", entity: { type: "request", id: r.id }, meta: { screen: step.screen, wizardStep, ...designMeta } });
    return { requestId: r.id, wizardStep };
  });
}

/**
 * Черновик одному мастеру → всем мастерам уровня. Заявка уже для всех (двойное нажатие) — успех без второй записи; прямую
 * отправленную изменить нельзя — её видит мастер.
 */
export async function sendToAll(user: CurrentUser, input: { requestId: string }): Promise<void> {
  await transaction(async (tx) => {
    await requireOrderer(tx, user);
    const r = await loadOwnRequest(tx, user, input.requestId);
    const { count } = await tx.request.updateMany({
      where: { id: r.id, status: "DRAFT", mode: "DIRECT" },
      data: { mode: "TENDER", targetExecutorId: null, portfolioItemId: null },
    });
    if (count === 0) {
      if ((await loadOwnRequest(tx, user, r.id)).mode !== "TENDER") fail.conflict(e.sendToAllClosed);
      return;
    }
    await auditByUser(tx, user, r.id, {
      action: "request.sent_to_all",
      entity: { type: "request", id: r.id },
      before: { mode: "DIRECT", targetExecutorId: r.targetExecutorId },
      after: { mode: "TENDER" },
    });
  });
}

/**
 * Все экраны мастера сохранены; желаемая дата не прошла (черновик мог пролежать: при сохранении шага она ещё была
 * впереди); файлы дизайн-проекта — только с отметкой «убрал контакты»; в онлайн-замере
 * (сценарий 5) — ещё три размера и фото с рулеткой.
 */
async function requireComplete(tx: Tx, r: RequestWithType, path: RequestPath): Promise<void> {
  if (r.wizardStep < WIZARD_SCREENS.length || !r.segment || !(r.furnitureTypeId || r.customType)) fail.validation(e.incomplete);
  if (r.desiredDate !== null && isPastDay(r.desiredDate)) fail.validation(e.datePassed);
  if (r.designConfirmedAt === null && (await tx.storedFile.count({ where: { requestId: r.id, purpose: "REQUEST_DESIGN" } })) > 0) {
    fail.validation(ru.requests.validation.designContactsRequired);
  }
  if (path === TZ_PATH || !flowRules(path).selfMeasure) return;
  const photos = await tx.storedFile.count({ where: { requestId: r.id, purpose: "REQUEST_ROOM" } });
  if (!selfMeasureComplete(parseDetails(r.details), photos)) fail.validation(ru.requests.pre.errors.selfMeasureIncomplete);
}

/**
 * Отправка заявки: DRAFT → OPEN, тендер видят исполнители сегмента, прямой запрос — только выбранный исполнитель.
 * Путь заявки запоминается при отправке: по умолчанию — путь ТЗ (торг → оферта); при флаге preContractFlows —
 * сценарий до договора из настройки площадки (ADR-005). «Замерщик площадки»: DRAFT → PLATFORM_MEASURING.
 */
export async function publishRequest(user: CurrentUser, input: { requestId: string }): Promise<void> {
  await transaction(async (tx) => {
    await requireOrderer(tx, user);
    const r = await loadOwnRequest(tx, user, input.requestId);
    const path = await newRequestPath(tx);
    const to = transition(REQUEST_TRANSITIONS, "publish", r.status, "CLIENT", path);
    await requireComplete(tx, r, path);
    // Прямой запрос недоступному исполнителю или себе — CONFLICT уже здесь, даже если заявка сначала ждёт замерщика.
    const recipients = await executorRecipients(tx, r);

    const preContractFlow = path === TZ_PATH ? null : path;
    // `mode` — получатели посчитаны по нему, а «Показать заявку всем мастерам» мог пройти в другой вкладке после чтения.
    expectOneUpdated(await tx.request.updateMany({ where: { id: r.id, status: r.status, mode: r.mode }, data: { status: to, preContractFlow, publishedAt: new Date() } }));
    // Предел — в той же транзакции и после всех проверок: отказ откатывает и отправку, и счётчик, поэтому заявка остаётся
    // черновиком, а незаполненные шаги и повтор уже отправленной заявки попыток не тратят.
    const { allowed } = await hitRateLimit(`request.publish:${user.id}`, PUBLISH_RATE, tx);
    if (!allowed) fail.rateLimited(e.publishLimit);
    await auditByUser(tx, user, r.id, {
      action: "request.published",
      entity: { type: "request", id: r.id },
      before: { status: r.status },
      after: { status: to, path },
      meta: { mode: r.mode, segment: r.segment, recipients: to === "OPEN" ? recipients.length : 0 },
    });
    if (to === "OPEN") await announceToExecutors(tx, r, recipients);
    else await notifyOperatorsSiteMeasure(tx, r);
  });
}

/**
 * Ответы покупателя в удалённом черновике: стираются из базы вместе с отменой — это обещают окно «Удалить черновик?» и политика
 * конфиденциальности (п. 7.3). Адрес новые черновики не пишут (ADR-016), но прежние могли его сохранить.
 */
const ERASED_ANSWERS = {
  details: {},
  wishes: "",
  furnitureTypeId: null,
  customType: null,
  style: null,
  segment: null,
  segmentSuggested: null,
  city: "",
  desiredDate: null,
  address: null,
  district: null,
  complex: null,
  addressLat: null,
  addressLng: null,
  portfolioItemId: null,
  targetExecutorId: null,
} satisfies Prisma.RequestUncheckedUpdateManyInput;

/**
 * Файлы и иллюстрации удаляемых черновиков. Файлы открепляются (записи и байты заберёт files.cleanupOrphans), картинки
 * иллюстраций — тоже и до удаления самих иллюстраций: каскад убрал бы записи файлов, и байты остались бы в хранилище.
 */
async function dropDraftFiles(tx: Tx, requestIds: string[]): Promise<void> {
  const requestId = { in: requestIds };
  await tx.storedFile.updateMany({ where: { requestId }, data: { requestId: null } });
  await tx.storedFile.updateMany({ where: { visualization: { requestId } }, data: { visualizationId: null } });
  await tx.visualization.deleteMany({ where: { requestId } });
}

export const JOB_ERASE_DELETED_DRAFTS = "requests.eraseDeletedDrafts";
const ERASE_BATCH = 200;

/**
 * Разовая чистка черновиков, удалённых до того, как удаление стало стирать ответы. Нестёртый узнаётся по городу: у колонки
 * есть умолчание, а стёртый — с пустым; поэтому повтор задачи ничего не меняет.
 */
export const eraseDeletedDrafts: JobHandler = async (_payload, ctx) => {
  let erased = 0;
  for (;;) {
    const batch = await transaction(async (tx) => {
      const drafts = await tx.request.findMany({ where: { ...DELETED_DRAFT, city: { not: "" } }, select: { id: true }, take: ERASE_BATCH });
      const ids = drafts.map((r) => r.id);
      if (ids.length === 0) return 0;
      await dropDraftFiles(tx, ids);
      await tx.request.updateMany({ where: { id: { in: ids }, ...DELETED_DRAFT }, data: ERASED_ANSWERS });
      return ids.length;
    });
    erased += batch;
    if (batch < ERASE_BATCH) break;
  }
  ctx.log.info("requests.deleted_drafts.erased", { erased });
};

/**
 * Заказчик отменяет заявку до договора или удаляет черновик (его ответы стираются, файлы открепляются — их заберёт чистка). Неотвеченные и выбранный отклики отклоняются; замер до выезда
 * отменяется, а после выезда фиксируется как «без сделки» с платой за выезд по условиям отклика (только запись).
 * Все переходы — по таблицам (transitions.ts); заявка меняется первой, поэтому двойной клик даст CONFLICT.
 */
export async function cancelRequest(user: CurrentUser, input: { requestId: string; reason?: string }): Promise<void> {
  await cancel(user, input, false);
}

/**
 * «Удалить черновик»: только пока заявка не отправлена — в устаревшей вкладке кнопка иначе отменила бы заявку, которую уже
 * видят мастера. Черновик уже удалён — успех.
 */
export async function deleteDraft(user: CurrentUser, input: { requestId: string }): Promise<void> {
  await cancel(user, input, true);
}

async function cancel(user: CurrentUser, input: { requestId: string; reason?: string }, draftOnly: boolean): Promise<void> {
  requireClient(user);
  await transaction(async (tx) => {
    const r = await loadOwnRequest(tx, user, input.requestId);
    if (draftOnly && r.status !== "DRAFT") {
      if (r.status !== "CANCELLED" || r.publishedAt !== null) fail.conflict(e.notDraft);
      return;
    }
    const to = transition(REQUEST_TRANSITIONS, "cancel", r.status, "CLIENT");
    const erased = r.status === "DRAFT" ? ERASED_ANSWERS : {};
    expectOneUpdated(await tx.request.updateMany({ where: { id: r.id, status: r.status }, data: { status: to, closedAt: new Date(), ...erased } }));

    if (r.status === "DRAFT") await dropDraftFiles(tx, [r.id]);

    const affected = await tx.offer.findMany({
      where: { requestId: r.id, status: { in: ["SENT", "ACCEPTED"] } },
      select: { id: true, status: true, measurementTerms: true, measurementFee: true, executor: { select: { userId: true } } },
    });
    await tx.offer.updateMany({ where: { requestId: r.id, status: "SENT" }, data: { status: transition(OFFER_TRANSITIONS, "decline", "SENT", "CLIENT") } });

    const accepted = affected.find((o) => o.status === "ACCEPTED");
    if (accepted) {
      const offerTo = transition(OFFER_TRANSITIONS, "requestCancelled", accepted.status, "CLIENT");
      expectOneUpdated(await tx.offer.updateMany({ where: { id: accepted.id, status: accepted.status }, data: { status: offerTo } }));
      await closeMeasurement(tx, accepted);
    }

    await auditByUser(tx, user, r.id, {
      action: "request.cancelled",
      entity: { type: "request", id: r.id },
      before: { status: r.status },
      after: { status: to },
      meta: { reason: input.reason ?? "" },
    });
    const request = n.requestLine(requestTitle(r), r.number, r.city);
    for (const o of affected) {
      await notify(tx, { userId: o.executor.userId, kind: "request.cancelled", title: n.cancelled.title, body: n.cancelled.body(request), link: links.executor(r.id) });
    }
  });
}

/** Замер выбранного отклика при отмене заявки: до выезда — CANCELLED, после — NO_DEAL с платой за выезд (запись). */
async function closeMeasurement(tx: Tx, offer: { id: string; measurementTerms: string; measurementFee: number | null }) {
  const m = await tx.measurement.findFirst({ where: { offerId: offer.id, status: { in: ["SCHEDULED", "DONE"] } }, select: { id: true, status: true } });
  if (!m) return;
  const data =
    m.status === "SCHEDULED"
      ? { status: transition(MEASUREMENT_TRANSITIONS, "cancel", m.status, "CLIENT") }
      : { status: transition(MEASUREMENT_TRANSITIONS, "noDeal", m.status, "CLIENT"), feeAccrued: offer.measurementTerms === "FEE_IF_NO_DEAL" ? offer.measurementFee : null };
  expectOneUpdated(await tx.measurement.updateMany({ where: { id: m.id, status: m.status }, data }));
}

// ─── чтение для экранов заказчика ────────────────────────────────────────────

/** Удалённый черновик: отменён, но отправлен не был. Отменённым заказом он не считается и в списках не показывается. */
export const DELETED_DRAFT = { status: "CANCELLED", publishedAt: null } satisfies Prisma.RequestWhereInput;

/**
 * Город для шага «Город и срок». В базе у колонки есть умолчание, поэтому до этого шага её значение — не выбор человека:
 * тогда — город его прошлой заявки, а её нет — пусто.
 */
async function cityOf(r: RequestWithType): Promise<string> {
  if (r.status !== "DRAFT" || r.wizardStep > screenIndex("place")) return r.city;
  const last = await db.request.findFirst({ where: { clientId: r.clientId, publishedAt: { not: null } }, orderBy: { publishedAt: "desc" }, select: { city: true } });
  return last?.city ?? "";
}

/** Черновик для мастера: сохранённые ответы и фото; у прямой заявки — город мастера и виды мебели, которые он делает. */
export async function getDraft(user: CurrentUser, requestId: string) {
  const r = await loadOwnRequest(db, user, requestId);
  const photos = await db.storedFile.findMany({
    where: { requestId, purpose: "REQUEST_ROOM" },
    orderBy: { sortOrder: "asc" },
    select: { id: true, provider: true, storageKey: true },
  });
  const target = r.targetExecutorId
    ? await db.executorProfile.findUnique({ where: { id: r.targetExecutorId }, select: { publicNumber: true, segment: true } })
    : null;
  // Подпись, город и виды мебели мастера прямой заявки — какими их видит покупатель (companies: режим показа имени, город без контактов).
  const [shown, furniture] = r.targetExecutorId ? await Promise.all([executorDisplayOf(db, r.targetExecutorId), furnitureMadeBy(r.targetExecutorId)]) : [null, []];
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    mode: r.mode,
    furnitureTypeId: r.furnitureTypeId,
    customType: r.customType,
    style: r.style,
    details: parseDetails(r.details),
    segment: r.segment,
    segmentSuggested: r.segmentSuggested,
    city: await cityOf(r),
    desiredDate: r.desiredDate,
    wishes: r.wishes,
    wizardStep: r.wizardStep,
    typeChosen: r.furnitureTypeId !== null || r.customType !== null,
    title: requestTitle(r),
    photos: await roomPhotos(photos),
    design: await designWithHidden(r.id),
    designConfirmed: r.designConfirmedAt !== null,
    target: target && shown && { ...target, city: shown.address, furniture },
    targetLabel: shown?.label ?? null,
  };
}
export type Draft = Awaited<ReturnType<typeof getDraft>>;

/** Работа из портфолио для «Хочу похожее»: тип и исполнитель без личных данных. */
/** Работа для «Хочу похожее» глазами заказчика: своя работа не найдётся (самосделка запрещена). */
export async function likeTarget(portfolioItemId: string, user: Pick<CurrentUser, "id">) {
  const item = await findLikeablePortfolioItem(db, portfolioItemId, user.id);
  if (!item) return fail.notFound(e.portfolioNotFound);
  const { label } = await executorDisplayOf(db, item.executorId);
  return { id: item.id, title: item.title, furnitureTypeId: item.furnitureTypeId, style: item.style, executor: { ...item.executor, label } };
}

/**
 * Мастер прямой заявки по публичному номеру глазами заказчика (профиль мастера → «Предложить заказ»): номер, уровень и
 * подпись по режиму «имя скрыто / показано» (companies, №6) — та же, что у `likeTarget` и `getDraft().targetLabel`. Нет
 * такого мастера, он не подтверждён, заблокирован или это сам заказчик — NOT_FOUND (как у likeTarget).
 */
export async function executorTarget(
  publicNumber: number,
  user: Pick<CurrentUser, "id">,
): Promise<{ publicNumber: number; segment: Segment | null; label: string }> {
  const target = await findAddressableExecutor(db, publicNumber, user.id);
  if (!target) return fail.notFound(ru.companies.errors.executorNotFound);
  const { label } = await executorDisplayOf(db, target.id);
  return { publicNumber: target.publicNumber, segment: target.segment, label };
}

/** «Мои заявки»: свои заявки с числом действующих откликов и обложкой — первым фото помещения. */
export async function listMyRequests(user: CurrentUser) {
  requireClient(user);
  const rows = await db.request.findMany({
    where: { clientId: user.id, NOT: DELETED_DRAFT },
    orderBy: { updatedAt: "desc" },
    include: {
      furnitureType: { select: { name: true, slug: true } },
      _count: { select: { offers: { where: { status: { not: "WITHDRAWN" } } } } },
      photos: coverPhoto,
    },
  });
  const cover = await coversOf(rows);
  return rows.map((r) => ({
    cover: cover(r),
    id: r.id,
    number: r.number,
    title: requestTitle(r),
    status: r.status,
    mode: r.mode,
    path: pathOf(r),
    segment: r.segment,
    city: r.city,
    /** Ключ вида мебели; `null` — не выбран или «свой вариант». */
    furniture: r.furnitureType?.slug ?? null,
    wizardStep: r.wizardStep,
    createdAt: r.createdAt,
    publishedAt: r.publishedAt,
    offersCount: r._count.offers,
  }));
}

/** Заявка заказчика для экрана откликов: статус, выбранный отклик, замер и сделка. */
export async function getClientRequest(user: CurrentUser, requestId: string) {
  const r = await loadOwnRequest(db, user, requestId);
  const [chosen, deal, offersCount] = await Promise.all([
    db.offer.findFirst({
      where: { requestId, status: "ACCEPTED" },
      include: { measurement: true, executor: { select: { publicNumber: true } } },
    }),
    db.deal.findUnique({ where: { requestId }, select: { id: true, number: true } }),
    db.offer.count({ where: { requestId, status: { not: "WITHDRAWN" } } }),
  ]);
  const m = chosen?.measurement ?? null;
  return {
    id: r.id,
    number: r.number,
    title: requestTitle(r),
    status: r.status,
    mode: r.mode,
    segment: r.segment,
    style: r.style,
    details: parseDetails(r.details),
    city: r.city,
    desiredDate: r.desiredDate,
    wishes: r.wishes,
    wizardStep: r.wizardStep,
    publishedAt: r.publishedAt,
    path: pathOf(r),
    offersCount,
    chosen: chosen && {
      id: chosen.id,
      executorNumber: chosen.executor.publicNumber,
      executorLabelGen: (await executorDisplayOf(db, chosen.executorId)).labelGen,
      priceTiyn: chosen.priceTiyn,
      measurementTerms: chosen.measurementTerms,
      measurementFee: chosen.measurementFee,
    },
    measurement: m && { id: m.id, status: m.status, scheduledAt: m.scheduledAt, finalPrice: m.finalPrice, result: m.result },
    deal,
    design: await designWithHidden(r.id),
    designConfirmed: r.designConfirmedAt !== null,
    pre: await preContractView(db, r, chosen),
  };
}
export type ClientRequest = Awaited<ReturnType<typeof getClientRequest>>;
