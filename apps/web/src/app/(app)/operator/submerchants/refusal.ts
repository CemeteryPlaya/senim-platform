import { z } from "zod";
import { ru } from "@/i18n/ru";
import { isAppError } from "@/platform/errors";
import { to } from "../../_shell/paths";

/**
 * Отказы кода при выгрузке реестра субмерчантов. Обработчик маршрута отдаёт файл, а не форму действия, поэтому ошибку
 * кода показывает экран: маршрут возвращает на него 303 с кодом ошибки в адресе (`?error=…`, у неверного кода — и
 * `left`), экран берёт текст из ru по коду. Текста и ПДн в адресе нет.
 */

/** Коды ошибок в адресе: формат кода (проверка маршрута), отказы identity по коду, второй фактор не пройден. */
const REFUSALS = ["code_format", "mfa_wrong_code", "mfa_code_reused", "mfa_too_many_attempts", "mfa_not_enrolled", "mfa_required"] as const;
type RefusalCode = (typeof REFUSALS)[number];

export type Refusal = { error: RefusalCode; left?: number };

const IDENTITY_REFUSALS: readonly string[] = ["mfa_wrong_code", "mfa_code_reused", "mfa_too_many_attempts", "mfa_not_enrolled"];

/**
 * Ошибка проверки кода или раскрытия → отказ для экрана; `null` — не отказ кода (маршрут отвечает ошибкой как есть).
 * Отказы identity по коду узнаются по машинной причине (`details.reason`, modules/identity/remote-errors.ts).
 */
export function refusalOf(e: unknown): Refusal | null {
  if (!isAppError(e)) return null;
  if (e.code === "MFA_REQUIRED") return { error: "mfa_required" };
  const reason = e.details?.["reason"];
  if (typeof reason !== "string" || !IDENTITY_REFUSALS.includes(reason)) return null;
  const left = e.details?.["left"];
  return typeof left === "number" ? { error: reason as RefusalCode, left } : { error: reason as RefusalCode };
}

/** Адрес экрана реестра с отказом. */
export function refusalHref(r: Refusal): string {
  const query = new URLSearchParams({ error: r.error, ...(r.left !== undefined ? { left: String(r.left) } : {}) });
  return `${to("/operator/submerchants")}?${query.toString()}`;
}

const refusalParams = z.object({ error: z.enum(REFUSALS), left: z.coerce.number().int().min(0).max(99).optional() });

const mfa = ru.identity.mfa;

/** Текст отказа для экрана по параметрам адреса; нет отказа или чужое значение — `null`. */
export function refusalText(params: Record<string, string | undefined>): string | null {
  const parsed = refusalParams.safeParse(params);
  if (!parsed.success) return null;
  const { error, left } = parsed.data;
  switch (error) {
    case "code_format":
      return mfa.errors.format;
    case "mfa_wrong_code":
      return left === undefined ? null : mfa.errors.wrongCode(left);
    case "mfa_code_reused":
      return mfa.errors.reused;
    case "mfa_too_many_attempts":
      return mfa.errors.tooMany;
    case "mfa_not_enrolled":
      return mfa.errors.notEnrolled;
    case "mfa_required":
      return mfa.stepUp;
  }
}
