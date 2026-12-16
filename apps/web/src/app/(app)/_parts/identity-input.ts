import "server-only";
import { ru } from "@/i18n/ru";
import { IDENTITY_REQUIRED, identityRequired, type CurrentUser, type PersonIdentity } from "@/modules/identity";
import { AppError, isAppError } from "@/platform/errors";

/**
 * Плоские поля формы → `identity` для модуля requests (спека 2026-12-13, п. 7.2). Полей нет — `undefined`: модуль сам
 * откажет IDENTITY_REQUIRED, если у покупателя нет ФИО и ИИН. Пришёл только ИИН (ФИО уже записано, форма показала его
 * текстом) — ФИО берётся из пользователя: RecordPerson без ФИО отвечает full_name_invalid. ФИО нет ни в форме, ни у
 * пользователя — IDENTITY_REQUIRED у поля ФИО (ошибка личности: обёртки действий пропускают её к полю).
 *
 * Отказ «нужны ФИО и ИИН» отсюда приходит раньше отказа шага только при подделанном запросе: честная форма показывает
 * поле ФИО, если оно не записано, и поле ИИН, пока ИИН не записан. Записи личности при этом нет.
 */
export function identityInput(user: Pick<CurrentUser, "fullName">, fields: { fullName?: string | undefined; iin?: string | undefined }): PersonIdentity | undefined {
  if (fields.fullName === undefined && fields.iin === undefined) return undefined;
  const fullName = fields.fullName ?? user.fullName;
  // Только подделанный запрос: форма без ФИО (когда оно не записано) или без ИИН; записи личности нет.
  if (!fullName || fields.iin === undefined) throw identityRequired({ fullName: !fullName, iin: fields.iin === undefined });
  return { fullName, iin: fields.iin };
}

/**
 * Ошибка личности — покупателю: общий текст IDENTITY_REQUIRED модуля («…для договора») заменяется строкой «для оферты»
 * (покупатель не видит слова «договор» — сторож buyer-words). Код и `details` (метка источника, ошибки у полей) — те же.
 */
export function forBuyer(e: unknown): unknown {
  if (isAppError(e) && e.details?.["reason"] === IDENTITY_REQUIRED.reason) return new AppError(e.code, ru.app.offer.identity.required, e.details);
  return e;
}
