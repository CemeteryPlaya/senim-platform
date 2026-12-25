import "server-only";
import path from "node:path";
import { db, transaction } from "@/platform/db";
import { env } from "@/platform/env";
import type { JobHandler } from "@/platform/jobs";
import type { Logger } from "@/platform/logger";
import { pruneLocalFiles, type PruneResult } from "./prune";
import { storageByName } from "./registry";
import { UNATTACHED } from "./upload";

/** Неприкреплённый файл старше суток — брошенная загрузка или проигравший повтор задачи (ai.visualize). */
export const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;
/** Загрузку старше двух часов уже не подтвердить: токен живёт час (TOKEN_TTL_MS в upload.ts). */
export const STALE_UPLOAD_MS = 2 * 60 * 60 * 1000;
const BATCH = 200;
/** Меньше DRAIN_BUDGET_MS (src/jobs.ts), чтобы за чисткой успели и другие задачи; остаток уйдёт следующему запуску. */
const BUDGET_MS = 10_000;

/**
 * Задача files.cleanupOrphans: записи и байты неприкреплённых файлов старше суток, для local — ещё и брошенные загрузки
 * в uploads/ (записи у них нет).
 */
export const cleanupOrphans: JobHandler = async (_payload, ctx) => {
  const removed = await removeOrphans(ctx.log);
  const { STORAGE_PROVIDER, STORAGE_LOCAL_DIR } = env();
  const staleUploads = STORAGE_PROVIDER === "local" ? (await pruneStaleUploads(STORAGE_LOCAL_DIR, ctx.log)).removed : 0;
  ctx.log.info("files.cleanup.done", { removed, staleUploads });
};

/**
 * Пачками, пока сироты не кончатся или не выйдет время; ответ — сколько удалено. Идём по возрастанию id: файл, который не
 * удалился, в этом запуске второй раз не берётся. Файлы сида (static) живут в public/ и не трогаются.
 */
export async function removeOrphans(log: Logger, opts: { clock?: () => number } = {}): Promise<number> {
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + BUDGET_MS;
  const before = new Date(Date.now() - ORPHAN_AGE_MS);
  let removed = 0;
  let after = "";
  for (;;) {
    const batch = await db.storedFile.findMany({
      where: { ...UNATTACHED, id: { gt: after }, createdAt: { lt: before }, provider: { not: "static" } },
      select: { id: true, provider: true, storageKey: true, previewKey: true },
      orderBy: { id: "asc" },
      take: BATCH,
    });
    for (const file of batch) {
      if (clock() >= deadline) return removed;
      if (await removeOrphan(file, log)) removed++;
      after = file.id;
    }
    if (batch.length < BATCH) return removed;
  }
}

/**
 * Удаляет запись, только если файл всё ещё не прикреплён. Одного условия в DELETE мало: ссылка с другой стороны
 * (визуализация, скан документа) строку файла не меняет, DELETE её не заметит, и ссылка обнулится. Поэтому сначала
 * блокировка: строку, на которую сейчас ставят ссылку, она пропустит, а уже поставленную увидит следующий запрос.
 */
function deleteUnattached(id: string): Promise<boolean> {
  return transaction(async (tx) => {
    const free = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "StoredFile" WHERE "id" = ${id} FOR UPDATE SKIP LOCKED`;
    if (free.length === 0) return false;
    return (await tx.storedFile.deleteMany({ where: { id, ...UNATTACHED } })).count > 0;
  });
}

/** Сначала запись, потом байты: файл, который как раз прикрепляют, не пропадёт. */
async function removeOrphan(file: { id: string; provider: string; storageKey: string; previewKey: string | null }, log: Logger): Promise<boolean> {
  const warn = (error: unknown) => log.warn("files.cleanup.delete_failed", { fileId: file.id, error });
  try {
    // Хранилище — до удаления записи: не настроено — запись остаётся, иначе его байты было бы не найти.
    const provider = await storageByName(file.provider);
    if (!(await deleteUnattached(file.id))) return false;
    for (const key of [file.storageKey, file.previewKey]) if (key) await provider.delete(key).catch(warn);
    return true;
  } catch (error) {
    warn(error);
    return false;
  }
}

/**
 * Брошенные загрузки local. В отличие от pruneLocalStorage — и в prod, и без метки владельца папки: файл в uploads/ старше
 * двух часов не нужен никакой базе. Корень — сама uploads/, поэтому фото, документы и файлы сида не задеваются.
 */
export function pruneStaleUploads(storageDir: string, log: Logger, now = Date.now()): Promise<PruneResult> {
  return pruneLocalFiles({
    root: path.join(storageDir, "uploads"),
    referenced: new Set(),
    now,
    graceMs: STALE_UPLOAD_MS,
    onError: (key, error) => log.warn("files.cleanup.delete_failed", { key, error }),
  });
}
