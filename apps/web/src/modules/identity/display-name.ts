import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ru } from "@/i18n/ru";
import { fail } from "@/platform/errors";
import { logger } from "@/platform/logger";
import { parseInput } from "@/platform/validation";
import { firstName, normalizeFullName } from "./full-name";
import { projectUser } from "./projection";
import { identity } from "./remote";
import { retriedOnce } from "./remote-errors";
import { currentSessionToken, type CurrentUser } from "./session";

const t = ru.app.onboarding.welcome;

/** Предел длины имени в кодовых единицах UTF-16 (JS `length`) — как displayNameMax в Go (kzid.go, jsLen). */
export const DISPLAY_NAME_MAX = 60;
/** Предел сырого ввода до нормализации: длиннее — заведомо не имя (защита разбора, а не правило имени). */
const RAW_MAX = 1000;
/** Хотя бы одна буква любого алфавита. */
const LETTER = /\p{L}/u;
/** Управляющие (Cc) и форматные (Cf) символы: невидимые и смена направления текста подменяют имя на экране. */
const HIDDEN = /[\p{Cc}\p{Cf}]/u;

/**
 * Имя для обращения — одно правило с identity (`displayName` в services/identity/internal/kzid.go), в том же порядке:
 * пробелы по краям убираются, внутри схлопываются в один (`normalizeFullName`: табуляция и перевод строки становятся
 * пробелом) → 1–60 кодовых единиц UTF-16 (эмодзи — 2) → хотя бы одна буква → ни одного управляющего или форматного
 * символа. Пусто — «Напишите имя», прочее — «Имя — от 1 до 60 символов, с буквами» (один текст на поле).
 */
export const displayNameField = z
  .string()
  .max(RAW_MAX, t.nameInvalid)
  .transform(normalizeFullName)
  .superRefine((name, ctx) => {
    if (name.length === 0) ctx.addIssue({ code: "custom", message: t.nameRequired });
    else if (name.length > DISPLAY_NAME_MAX || !LETTER.test(name) || HIDDEN.test(name)) ctx.addIssue({ code: "custom", message: t.nameInvalid });
  });

const inputSchema = z.strictObject({ name: displayNameField });

/**
 * Имя для обращения (приветствие, шапка): имя, которое человек указал сам → имя из ФИО (`firstName`: второе слово при
 * ровно трёх словах) → `null`. Юридические места (договор, акт, подпись, реестр) его не используют — только ФИО.
 */
export function nameOf(user: { displayName: string | null; fullName: string | null }): string | null {
  return user.displayName || firstName(user.fullName);
}

/**
 * Сохранить своё имя для обращения (шаг входа «Как к вам обращаться?» и смена из «Моих данных»): только заказчик и мастер
 * (identity отвечает сотруднику role_forbidden — здесь отказ до вызова). Правило имени — `displayNameField` (ошибка у
 * поля `name`), его же проверяет identity (display_name_invalid → у поля `name`). Ключ идемпотентности — свой на вызов:
 * повтор после обрыва связи — тот же запрос; то же имя ещё раз identity не пишет. Ответ — в проекцию. Возвращает имя в
 * том виде, в каком его сохранил identity.
 */
export async function setOwnDisplayName(user: Pick<CurrentUser, "id" | "role">, raw: string): Promise<string> {
  if (user.role !== "CLIENT" && user.role !== "EXECUTOR") return fail.forbidden();
  const { name } = parseInput(inputSchema, { name: raw });
  const sessionToken = await currentSessionToken();
  const request = { sessionToken, displayName: name, idempotencyKey: randomUUID() };
  const res = await retriedOnce(() => identity().setDisplayName(request));
  if (res.user?.id !== user.id) {
    logger.error("identity.call_rejected", { reason: res.user ? "user_of_other_session" : "response_without_user" });
    return fail.unavailable(ru.common.errors.generic);
  }
  await projectUser(res.user);
  return res.user.displayName;
}
