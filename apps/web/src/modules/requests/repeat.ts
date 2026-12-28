import "server-only";
import { findAddressableExecutor } from "@/modules/companies";
import { attachFiles, saveFile, storageByName } from "@/modules/files";
import type { CurrentUser } from "@/modules/identity";
import { ru } from "@/i18n/ru";
import { todayAstana } from "@/platform/astana";
import { db, isUniqueViolation, transaction, type Tx } from "@/platform/db";
import { fail } from "@/platform/errors";
import { logger } from "@/platform/logger";
import { enforceRateLimit } from "@/platform/rate-limit";
import { auditByUser, loadOwnRequest, requireOrderer, type RequestWithType } from "./access";
import { findDraftByKey } from "./drafts";
import { LIMITS, parseDetails, screenIndex, type RepeatRequestInput } from "./schema";

const e = ru.requests.errors;

/** Каждый повтор читает, пережимает и пишет до десяти фото. */
const REPEAT_RATE = { limit: 10, windowSec: 86_400 };

/** `toAll` — заявка была одному мастеру, а он больше не принимает; `designLeft` — файлы проекта остались у старой заявки. */
export type RepeatedRequest = { requestId: string; toAll: boolean; designLeft: boolean };

/**
 * «Отправить заново с изменениями»: новый черновик с ответами своей отменённой заявки, открытый на проверке. Фото помещения
 * копируются (у старой заявки остаются), файлы дизайн-проекта — нет: отметку о контактах человек ставит заново. Повтор с тем
 * же ключом — тот же черновик, пока он черновик.
 */
export async function repeatRequest(user: CurrentUser, input: RepeatRequestInput): Promise<RepeatedRequest> {
  // До копирования фото — чтобы не писать их зря; решает повторная проверка в транзакции (createCopy).
  await transaction((tx) => requireOrderer(tx, user));
  const source = await loadOwnRequest(db, user, input.requestId);
  const known = await findDraftByKey(db, user, input.clientKey);
  if (known) {
    // Черновик этого ключа удалён или отправлен: вернуть его — увести человека не туда.
    if (known.status !== "DRAFT") fail.conflict(e.notDraft);
    return outcome(source, known);
  }
  // Удалённый черновик — не отменённая заявка: его фото уже откреплены.
  if (source.status !== "CANCELLED" || source.publishedAt === null) fail.conflict(e.repeatOnlyCancelled);
  await enforceRateLimit(`request.repeat:${user.id}`, REPEAT_RATE, e.repeatRateLimited);

  // Байты — до транзакции: она не должна ждать хранилище. Упадёт транзакция — копии останутся ничьими, их заберёт чистка.
  const fileIds = await copyRoomPhotos(user, source.id);
  try {
    return await outcome(source, await transaction((tx) => createCopy(tx, user, source, input.clientKey, fileIds)));
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // Тот же ключ пришёл одновременно: черновик уже создал соседний запрос.
    const twin = await findDraftByKey(db, user, input.clientKey);
    if (!twin) throw error;
    return outcome(source, twin);
  }
}

async function outcome(source: RequestWithType, draft: { id: string; mode: RequestWithType["mode"] }): Promise<RepeatedRequest> {
  const design = await db.storedFile.count({ where: { requestId: source.id, purpose: "REQUEST_DESIGN" } });
  return { requestId: draft.id, toAll: source.mode === "DIRECT" && draft.mode === "TENDER", designLeft: design > 0 };
}

/** Свои фото помещения копиями. У заявки бывают и фото замерщика площадки, и скрытые оператором — их человек не прикладывал или не может. */
async function copyRoomPhotos(user: CurrentUser, requestId: string): Promise<string[]> {
  const photos = await db.storedFile.findMany({
    where: { requestId, purpose: "REQUEST_ROOM", uploadedById: user.id, hiddenAt: null },
    orderBy: { sortOrder: "asc" },
    take: LIMITS.photos,
    select: { id: true, provider: true, storageKey: true },
  });
  const copies: string[] = [];
  for (const photo of photos) {
    const bytes = await (await storageByName(photo.provider)).get(photo.storageKey);
    if (!bytes) {
      logger.warn("requests.repeat: photo is missing", { fileId: photo.id });
      continue;
    }
    copies.push((await saveFile({ purpose: "REQUEST_ROOM", bytes, uploadedById: user.id })).id);
  }
  return copies;
}

async function createCopy(tx: Tx, user: CurrentUser, source: RequestWithType, clientKey: string, fileIds: string[]) {
  await requireOrderer(tx, user);
  const target = await availableTarget(tx, user, source);
  const type = source.furnitureTypeId ? await tx.furnitureType.findFirst({ where: { id: source.furnitureTypeId, active: true }, select: { id: true } }) : null;
  const dateLeft = source.desiredDate !== null && source.desiredDate.toISOString().slice(0, 10) >= todayAstana();
  const draft = await tx.request.create({
    data: {
      clientId: user.id,
      clientKey,
      mode: target ? "DIRECT" : "TENDER",
      targetExecutorId: target,
      portfolioItemId: target ? source.portfolioItemId : null,
      furnitureTypeId: type?.id ?? null,
      customType: source.customType,
      style: source.style,
      details: parseDetails(source.details),
      segment: source.segment,
      segmentSuggested: source.segmentSuggested,
      city: source.city,
      desiredDate: dateLeft ? source.desiredDate : null,
      wishes: source.wishes,
      // Отправленная заявка заполнена целиком; у сида шаги не посчитаны.
      wizardStep: screenIndex("send"),
    },
  });
  if (fileIds.length > 0) await attachFiles(tx, { fileIds, uploadedById: user.id, owner: { requestId: draft.id }, purpose: "REQUEST_ROOM" });
  await auditByUser(tx, user, draft.id, {
    action: "request.repeated",
    entity: { type: "request", id: draft.id },
    after: { status: "DRAFT", mode: draft.mode },
    meta: { from: source.id, photos: fileIds.length },
  });
  return draft;
}

/** Мастер прямой заявки, если он ещё принимает заявки, — то же правило, что при создании черновика. */
async function availableTarget(tx: Tx, user: CurrentUser, source: RequestWithType): Promise<string | null> {
  if (source.mode !== "DIRECT" || !source.targetExecutorId) return null;
  const master = await tx.executorProfile.findUnique({ where: { id: source.targetExecutorId }, select: { publicNumber: true } });
  return master ? ((await findAddressableExecutor(tx, master.publicNumber, user.id))?.id ?? null) : null;
}
