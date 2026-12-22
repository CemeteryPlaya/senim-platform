import { ru } from "@/i18n/ru";
import { storageByName } from "@/modules/files";
import { sha256Hex } from "@/platform/crypto";
import { db } from "@/platform/db";
import { fail } from "@/platform/errors";
import { logger } from "@/platform/logger";

// Отдельный файл: байты версии нужны и read.ts (PDF на экран), и signing.ts (загрузка в SIGEX), а read.ts импортирует signing.ts.

const t = ru.documents;

type StoredDocument = { id: string; sha256: string; file: { provider: string; storageKey: string } };

/** Байты версии из хранилища, сверенные с Document.sha256: подменённый файл не отдаём и не подписываем. */
export async function originalBytes(doc: StoredDocument): Promise<Uint8Array> {
  const bytes = await (await storageByName(doc.file.provider)).get(doc.file.storageKey);
  if (!bytes) return fail.notFound(t.errors.notFound);
  if (sha256Hex(bytes) !== doc.sha256) {
    logger.error("documents: хэш файла не совпадает с документом", { documentId: doc.id });
    return fail.unavailable(t.errors.damaged);
  }
  return bytes;
}

/** То же по id документа. */
export async function originalPdfBytes(documentId: string): Promise<Uint8Array> {
  const doc = await db.document.findUnique({ where: { id: documentId }, select: { id: true, sha256: true, file: { select: { provider: true, storageKey: true } } } });
  if (!doc) return fail.notFound(t.errors.notFound);
  return originalBytes(doc);
}
