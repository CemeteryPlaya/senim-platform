import "server-only";
import { identityRequired, type CurrentUser, type PersonIdentity } from "@/modules/identity";

/**
 * Плоские поля формы → `identity` для модуля requests (спека 2026-12-13, п. 7.2). Полей нет — `undefined`: модуль сам
 * откажет IDENTITY_REQUIRED, если у покупателя нет ФИО и ИИН. Пришёл только ИИН (ФИО уже записано, форма показала его
 * текстом) — ФИО берётся из пользователя: RecordPerson без ФИО отвечает full_name_invalid. ФИО нет ни в форме, ни у
 * пользователя — IDENTITY_REQUIRED у поля ФИО (ошибка личности: обёртки действий пропускают её к полю).
 */
export function identityInput(user: Pick<CurrentUser, "fullName">, fields: { fullName?: string | undefined; iin?: string | undefined }): PersonIdentity | undefined {
  if (fields.fullName === undefined && fields.iin === undefined) return undefined;
  const fullName = fields.fullName ?? user.fullName;
  if (!fullName || fields.iin === undefined) throw identityRequired({ fullName: !fullName, iin: fields.iin === undefined });
  return { fullName, iin: fields.iin };
}
