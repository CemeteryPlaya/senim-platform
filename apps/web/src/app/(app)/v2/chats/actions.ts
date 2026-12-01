"use server";

import { z } from "zod";
import { CHAT_MAX_ATTACHMENTS, CHAT_MAX_LENGTH, getChat, revokeClientPhone, sendMessage, shareClientPhone } from "@/modules/companies";
import { requireUser } from "@/modules/identity";
import { action } from "@/platform/action";
import { enforceRateLimit } from "@/platform/rate-limit";
import { chatRoomModel } from "./_parts/chat-view";

// Действия экрана диалога (v2). Свои обёртки над теми же функциями модуля `companies`, что и в v1: схема zod, затем
// `requireUser(...)` первой строкой; право на конкретный диалог (стороны отклика) и маску контактов проверяет модуль.
// Роли — обе стороны отклика: так же диалог переиспользует экран мастера.

const offerId = z.string().min(1).max(64);

/** Опрос раз в 5 с — 12 в минуту; лимит с большим запасом (несколько вкладок), при превышении клиент тихо паузит опрос. */
const LOAD_RATE = { limit: 60, windowSec: 60 };

/** Диалог с адресами вложений одним чтением (права проверяет модуль), словами стороны активной роли. */
async function roomOf(user: Parameters<typeof getChat>[0], id: string) {
  return chatRoomModel(await getChat(user, id, { attachments: true }), new Date(), user.role === "EXECUTOR" ? "EXECUTOR" : "CLIENT");
}

/** Обновление ленты опросом (раз в 5 с, пока вкладка видна). Чужой диалог — NOT_FOUND из модуля. */
export const loadChatAction = action("app.chat.load", z.strictObject({ offerId }), async (input) => {
  const user = await requireUser("CLIENT", "EXECUTOR");
  await enforceRateLimit(`chat.load:${user.id}`, LOAD_RATE);
  return roomOf(user, input.offerId);
});

/**
 * Отправка сообщения. Ответ — вся лента после записи (свежее сообщение уже в ней): оптимистичного добавления нет.
 * Фото — id файлов, уже загруженных общим `v2/_upload` с назначением MESSAGE; число, владение и назначение проверяет
 * модуль (не больше CHAT_MAX_ATTACHMENTS). Сообщение только с фото без текста модуль не принимает («Напишите сообщение»).
 */
export const sendMessageAction = action(
  "app.chat.send",
  z.strictObject({
    offerId,
    text: z.string().max(CHAT_MAX_LENGTH * 2),
    fileIds: z.array(z.string().min(1).max(64)).max(CHAT_MAX_ATTACHMENTS).default([]),
    /** Ключ повтора отправки: повтор с тем же ключом отдаёт то же сообщение (модуль). */
    clientKey: z.uuid().optional(),
  }),
  async (input) => {
    const user = await requireUser("CLIENT", "EXECUTOR");
    await sendMessage(user, input.offerId, input.text, input.fileIds, input.clientKey);
    return roomOf(user, input.offerId);
  },
);

/**
 * «Показать мой телефон мастеру» / «Скрыть телефон» (флаг clientPhoneConsent, как v1): только покупатель отклика; флаг,
 * условия (переписка была, чат открыт, оферты нет) и повтор (CONFLICT) проверяет модуль. Ответ — лента после изменения.
 */
export const shareClientPhoneAction = action("app.chat.sharePhone", z.strictObject({ offerId }), async (input) => {
  const user = await requireUser("CLIENT");
  await shareClientPhone(user, input.offerId);
  return roomOf(user, input.offerId);
});

export const revokeClientPhoneAction = action("app.chat.revokePhone", z.strictObject({ offerId }), async (input) => {
  const user = await requireUser("CLIENT");
  await revokeClientPhone(user, input.offerId);
  return roomOf(user, input.offerId);
});
