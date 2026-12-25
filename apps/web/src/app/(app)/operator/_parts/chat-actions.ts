"use server";

import { z } from "zod";
import { ru } from "@/i18n/ru";
import { CHAT_CLOSE_REASON_MAX, CHAT_CLOSE_REASON_MIN, closeChat, reopenChat } from "@/modules/companies";
import { requireUser } from "@/modules/identity";
import { action } from "@/platform/action";

const offerId = z.string().trim().min(1).max(64);
/** Границы — модуля; ошибку у поля причины ставит схема: сам модуль отвечает без указания поля. */
const reasonText = ru.companies.chat.moderation.reasonRequired(CHAT_CLOSE_REASON_MIN, CHAT_CLOSE_REASON_MAX);

/**
 * «Закрыть чат» сделки с причиной: стороны только читают и видят причину. Только оператор (администратору — отказ, как и в
 * модуле); аудит, уведомления и защита от двойного закрытия (CONFLICT) — в `companies.closeChat`.
 */
export const closeChatAction = action(
  "app.operator.closeChat",
  z.unknown().pipe(z.object({ offerId, reason: z.string({ error: reasonText }).trim().min(CHAT_CLOSE_REASON_MIN, reasonText).max(CHAT_CLOSE_REASON_MAX, reasonText) })),
  async (input) => {
    const user = await requireUser("OPERATOR");
    await closeChat(user, input.offerId, input.reason);
  },
);

/** «Открыть чат снова»: причины нет. */
export const reopenChatAction = action("app.operator.reopenChat", z.unknown().pipe(z.object({ offerId })), async (input) => {
  const user = await requireUser("OPERATOR");
  await reopenChat(user, input.offerId);
});
