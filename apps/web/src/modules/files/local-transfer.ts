import { ru } from "@/i18n/ru";
import type { CurrentUser } from "@/modules/identity";
import { fail } from "@/platform/errors";
import { contentDisposition } from "./disposition";
import { storageByName } from "./registry";
import { openUploadToken, verifyDownload, type DownloadQuery } from "./signing";

/**
 * Обмен байтами с local-хранилищем через наши маршруты:
 * PUT /api/files/upload?token=… и GET /api/files/<ключ>?exp&sig. s3 и blob обходятся без них.
 */

const MB = 1024 * 1024;

export async function receiveLocalUpload(user: CurrentUser, input: { token: string; body: ReadableStream<Uint8Array> | null }): Promise<void> {
  const claims = openUploadToken(input.token);
  if (!claims || claims.provider !== "local") return fail.validation(ru.files.errors.expired);
  if (claims.userId !== user.id) return fail.forbidden();
  if (!input.body) return fail.validation(ru.files.errors.notUploaded);
  const local = await storageByName("local");
  if (!local.putStream) return fail.unavailable();
  switch (await local.putStream(claims.stagingKey, input.body, claims.maxBytes)) {
    case "stored":
      return;
    case "empty":
      return fail.validation(ru.files.errors.notUploaded);
    case "tooLarge":
      return fail.validation(ru.files.errors.tooLarge(Math.round(claims.maxBytes / MB)));
    // Обрыв у телефона — обычное дело: отказ с текстом, а не 500 и «route failed» в журнале.
    case "interrupted":
      return fail.validation(ru.files.errors.incomplete);
  }
}

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" };

/** null — подпись неверна или истекла, ключ временный или файла нет: маршрут отвечает 404. */
export async function readLocalDownload(query: DownloadQuery): Promise<{ bytes: Uint8Array; contentType: string; disposition: string } | null> {
  if (query.key.startsWith("uploads/")) return null; // непроверенные байты наружу не отдаём
  if (!verifyDownload(query)) return null;
  const bytes = await (await storageByName("local")).get(query.key).catch(() => null);
  if (!bytes) return null;
  const ext = query.key.split(".").pop()?.toLowerCase() ?? "";
  return { bytes, contentType: TYPES[ext] ?? "application/octet-stream", disposition: contentDisposition(query.name) };
}
