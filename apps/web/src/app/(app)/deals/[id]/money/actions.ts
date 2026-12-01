"use server";

import { z } from "zod";
import { formatDateTime } from "@/features/format/format";
import { shareDocument } from "@/modules/documents";
import { requireUser } from "@/modules/identity";
import { action } from "@/platform/action";

/**
 * «Поделиться» актом или выпиской: подписанная ссылка на документ. Права (сторона сделки) и допустимость (только акт и
 * выписка) проверяет модуль documents; ссылка выпускается каждый раз заново, в аудит пишется выпуск. Модуль отдаёт
 * абсолютный адрес экрана документа (`APP_URL/d/<token>`).
 */
export const shareDocumentAction = action("app.deal.shareDocument", z.strictObject({ documentId: z.string().min(1).max(64) }), async ({ documentId }) => {
  const user = await requireUser();
  const link = await shareDocument(user, documentId);
  return { url: link.url, expires: formatDateTime(link.expiresAt) };
});
