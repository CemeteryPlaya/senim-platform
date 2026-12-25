import { Code, ConnectError } from "@connectrpc/connect";
import { ru } from "@/i18n/ru";
import { ErrorDetailSchema } from "@/gen/senim/common/v1/error_pb";
import { AppError, fail } from "@/platform/errors";
import { logger } from "@/platform/logger";
import { KYC_REASON_MAX, KYC_REASON_MIN } from "./kyc-policy";

const otp = ru.identity.otp.errors;
const mfa = ru.identity.mfa.errors;
const person = ru.identity.clientIdentity;
const contacts = ru.identity.contacts;
const registration = ru.identity.registration.errors;
const payout = ru.identity.payout.errors;
const kyc = ru.identity.kyc;
const consent = ru.consent.errors;
const email = ru.app.login.email.errors;
const displayName = ru.app.onboarding.welcome;

/** Машинная причина отказа email_already_verified (AppError.details.reason): адрес уже подтверждён, код не выдан. */
export const EMAIL_ALREADY_VERIFIED = "EMAIL_ALREADY_VERIFIED";
/** Машинная причина отказа email_code_expired (AppError.details.reason): действующего кода нет. */
export const EMAIL_CODE_EXPIRED = "EMAIL_CODE_EXPIRED";
/**
 * Машинная причина отказов otp_too_often и email_code_too_often (AppError.details.reason): новый код раньше минуты не
 * выдаётся — прежний ещё действует. Экраны входа и почты по ней ведут на шаг кода, а не показывают тупиковую ошибку.
 */
export const CODE_TOO_OFTEN = "CODE_TOO_OFTEN";

/**
 * Машинная причина отказа email_code_already_sent (AppError.details.reason): пауза не прошла, но на этот же адрес уже выдан
 * действующий код — его можно ввести. Экран почты только по ней открывает шаг кода «код уже отправлен».
 */
export const EMAIL_CODE_ALREADY_SENT = "EMAIL_CODE_ALREADY_SENT";

/** Отказ «на этот адрес уже выдан действующий код» (email_code_already_sent). */
export function isEmailCodeAlreadySent(e: unknown): boolean {
  return e instanceof AppError && e.details?.["reason"] === EMAIL_CODE_ALREADY_SENT;
}

/** Отказ «код устарел» по коду из письма (email_code_expired): действующего кода на этот адрес нет. */
export function isEmailCodeExpired(e: unknown): boolean {
  return e instanceof AppError && e.details?.["reason"] === EMAIL_CODE_EXPIRED;
}

/** Отказ «код уже отправлен, новый — через минуту» (otp_too_often, email_code_too_often). */
export function isCodeTooOften(e: unknown): boolean {
  return e instanceof AppError && e.details?.["reason"] === CODE_TOO_OFTEN;
}

/** Лимит «раз в минуту»: ошибка формы (без поля) с машинной причиной CODE_TOO_OFTEN. */
function tooOften(message: string): never {
  throw new AppError("RATE_LIMITED", message, { reason: CODE_TOO_OFTEN });
}

/** Коды, которые identity возвращает по контракту (proto/senim/identity/v1/identity.proto). */
export const IDENTITY_ERROR_CODES = [
  "invalid_phone",
  "otp_too_often",
  "otp_too_many_requests",
  "otp_too_many_today",
  "otp_global_limit",
  // Отправка кода по SMS (SMSC.kz): номер не принимает SMS; SMS точно не ушла — прежний код снова действует.
  "otp_undeliverable",
  "otp_send_failed",
  "otp_expired",
  "otp_wrong_code",
  "otp_attempts_exhausted",
  "user_blocked",
  "session_invalid",
  "session_token_invalid",
  "role_not_granted",
  "role_forbidden",
  "stand_disabled",
  "user_not_found",
  "caller_forbidden",
  "idempotency_key_reused",
  "invalid_request",
  "mfa_required",
  "mfa_not_required",
  "mfa_not_enrolled",
  "mfa_already_enrolled",
  "mfa_wrong_code",
  "mfa_code_reused",
  "mfa_too_many_attempts",
  "full_name_invalid",
  "iin_invalid",
  "iin_taken",
  "person_already_recorded",
  // Исправление ФИО и ИИН (CorrectPerson, ADR-021): документы стороны на проверке или подтверждены.
  "person_locked",
  "person_too_many_attempts",
  "instagram_invalid",
  "email_invalid",
  "person_missing",
  "bin_iin_invalid",
  "signer_required",
  "iban_invalid",
  "party_missing",
  "party_exists",
  "pii_key_unknown",
  "reveal_purpose_invalid",
  // Реестр субмерчантов (ADR-017) и сверка данных оператором (ADR-021): раскрытие без сессии действующего лица.
  "reveal_actor_required",
  "kyc_transition_forbidden",
  "kyc_documents_missing",
  "kyc_reason_invalid",
  "consent_version_invalid",
  "consent_not_revocable",
  "consent_missing",
  "revocation_closed",
  // Подтверждение почты (RequestEmailCode, VerifyEmailCode); неверный адрес — email_invalid, как у UpdateContacts.
  "email_code_too_often",
  "email_code_too_many",
  "email_code_expired",
  "email_code_wrong",
  "email_code_attempts_exhausted",
  "email_already_verified",
  "email_code_already_sent",
  // Имя для обращения (SetDisplayName).
  "display_name_invalid",
] as const;

export type IdentityErrorCode = (typeof IDENTITY_ERROR_CODES)[number];

/** Сбой на нашей стороне (контракт, токен, ключ, конфигурация): человеку причину не показываем. */
function broken(reason: string, cause?: unknown): never {
  // cause — Error: логгер пишет имя, сообщение (с маской телефонов и 12 цифр), стек и причины; токенов и телефонов в них нет.
  logger.error("identity.call_rejected", cause === undefined ? { reason } : { reason, cause });
  throw new AppError("UNAVAILABLE", ru.common.errors.generic);
}

/** params.left кодов otp_wrong_code, mfa_wrong_code и email_code_wrong: сколько попыток осталось; не число — сбой контракта. */
function attemptsLeft(code: "otp_wrong_code" | "mfa_wrong_code" | "email_code_wrong", params: Record<string, string>): number {
  const raw = params["left"];
  if (raw === undefined || !/^\d{1,2}$/.test(raw)) return broken(`${code}_without_left`);
  return Number(raw);
}

/** params.max кода instagram_invalid: предел длины имени; нет — имя с недопустимыми символами; не число — сбой контракта. */
function instagramMax(params: Record<string, string>): number | null {
  const raw = params["max"];
  if (raw === undefined) return null;
  if (!/^\d{1,3}$/.test(raw)) return broken("instagram_invalid_bad_max");
  return Number(raw);
}

/** params.reason кода iban_invalid: format или checksum (свои тексты); иное — сбой контракта. */
function ibanReason(params: Record<string, string>): "format" | "checksum" {
  const reason = params["reason"];
  if (reason === "format" || reason === "checksum") return reason;
  return broken("iban_invalid_bad_reason");
}

/**
 * Отказ по коду из письма — у поля `code` (экран почты показывает его под полем): `status` — вид ошибки, `reason` —
 * машинная причина для вызывающего кода.
 */
function codeFieldError(status: "VALIDATION" | "RATE_LIMITED", message: string, reason?: string): never {
  throw new AppError(status, message, { fieldErrors: { code: [message] }, ...(reason && { reason }) });
}

/** Ошибка формата одного поля формы: текст и он же у поля (формы показывают его под полем). */
function fieldInvalid(field: string, message: string): never {
  return fail.validation(message, { fieldErrors: { [field]: [message] } });
}

/** Каждый код контракта → ошибка приложения. Тип `never` в `default` не даёт забыть новый код. */
function byCode(code: IdentityErrorCode, params: Record<string, string>): never {
  switch (code) {
    case "invalid_phone":
      return fail.validation(otp.invalidPhone);
    case "otp_too_often":
      return tooOften(otp.tooOften);
    case "otp_too_many_requests":
      return fail.rateLimited(otp.tooManyRequests);
    case "otp_too_many_today":
      return fail.rateLimited(otp.tooManyToday);
    case "otp_global_limit":
      return fail.rateLimited(otp.tooManyGlobal);
    case "otp_undeliverable":
      return fail.validation(otp.undeliverable);
    case "otp_send_failed":
      return fail.unavailable(otp.sendFailed);
    case "otp_expired":
      return fail.validation(otp.expired);
    case "otp_wrong_code":
      return fail.validation(otp.wrongCode(attemptsLeft(code, params)));
    case "otp_attempts_exhausted":
      return fail.rateLimited(otp.attemptsExhausted);
    case "user_blocked":
      return fail.forbidden(otp.blocked);
    case "session_invalid":
      return fail.unauthenticated();
    case "role_not_granted":
      return fail.forbidden(ru.identity.switchRole.notGranted);
    case "role_forbidden":
      return fail.forbidden();
    case "stand_disabled":
      return fail.forbidden();
    case "user_not_found":
      return fail.notFound();
    case "mfa_required":
      return fail.mfaRequired();
    case "mfa_not_required":
      return fail.forbidden(mfa.notRequired);
    // Отказы по коду из приложения несут код identity машинной причиной (`reason`): обработчик выгрузки реестра
    // возвращает на экран код ошибки, а не текст (operator/submerchants/refusal.ts).
    case "mfa_not_enrolled":
      return fail.conflict(mfa.notEnrolled, { reason: code });
    case "mfa_already_enrolled":
      return fail.conflict(mfa.alreadyEnrolled);
    case "mfa_wrong_code": {
      const left = attemptsLeft(code, params);
      return fail.validation(mfa.wrongCode(left), { reason: code, left });
    }
    case "mfa_code_reused":
      return fail.validation(mfa.reused, { reason: code });
    case "mfa_too_many_attempts":
      throw new AppError("RATE_LIMITED", mfa.tooMany, { reason: code });
    case "full_name_invalid":
      return fieldInvalid("fullName", person.fullNameInvalid);
    case "iin_invalid":
      return fieldInvalid("iin", person.iinInvalid);
    case "iin_taken":
      return fail.conflict(person.iinTaken);
    case "person_already_recorded":
      return fail.conflict(person.alreadySet);
    case "person_locked":
      return fail.conflict(person.locked);
    case "person_too_many_attempts":
      return fail.rateLimited(person.tooMany);
    case "instagram_invalid": {
      const max = instagramMax(params);
      return fieldInvalid("instagram", max === null ? contacts.instagramInvalid : contacts.instagramTooLong(max));
    }
    case "email_invalid":
      return fieldInvalid("email", contacts.emailInvalid);
    case "person_missing":
      return fieldInvalid("binIin", registration.personMissing);
    case "bin_iin_invalid":
      return fieldInvalid("binIin", registration.binIinInvalid);
    case "signer_required":
      return fail.validation(registration.signerRequired);
    case "iban_invalid":
      return fieldInvalid("iban", payout[ibanReason(params)]);
    case "party_missing":
      return fail.conflict(payout.partyMissing);
    case "party_exists":
      return fail.conflict(registration.partyExists);
    case "kyc_transition_forbidden":
      // Решение по уже рассмотренным документам (двойной клик, второй оператор); у подачи — свой текст на месте вызова.
      return fail.conflict(kyc.errors.reviewed);
    case "kyc_documents_missing":
      return fail.conflict(kyc.errors.noDocuments);
    case "kyc_reason_invalid":
      return fieldInvalid("reason", kyc.reasonLength(KYC_REASON_MIN, KYC_REASON_MAX));
    case "consent_version_invalid":
      // Тот же номер редакции с другим текстом: текст в ru/consent.ts сменился без новой версии (ловит тест хэша).
      return fail.conflict(consent.versionChanged);
    case "consent_not_revocable":
      return fail.conflict(consent.notRevocable);
    case "consent_missing":
      return fail.conflict(consent.missing);
    case "revocation_closed":
      // Заявку решили раньше (двойной клик, второй оператор) или её нет.
      return fail.conflict(consent.revocationClosed);
    // Лимиты запроса и проверки — ошибка формы; отказы по самому коду — у поля кода.
    case "email_code_too_often":
      return tooOften(email.tooOften);
    case "email_code_already_sent":
      throw new AppError("RATE_LIMITED", email.alreadySent, { reason: EMAIL_CODE_ALREADY_SENT });
    case "email_code_too_many":
      // Тот же код и на часовой, и на суточный лимит (параметра нет): одна фраза.
      return fail.rateLimited(email.tooMany);
    case "email_code_expired":
      return codeFieldError("VALIDATION", email.expired, EMAIL_CODE_EXPIRED);
    case "email_code_wrong":
      return codeFieldError("VALIDATION", email.wrongCode(attemptsLeft(code, params)));
    case "email_code_attempts_exhausted":
      return codeFieldError("RATE_LIMITED", email.attemptsExhausted);
    case "email_already_verified":
      // Этот адрес уже подтверждён: код не выдан, шаг почты не нужен (email.ts обновляет проекцию).
      return fail.conflict(email.alreadyVerified, { reason: EMAIL_ALREADY_VERIFIED });
    case "display_name_invalid":
      // Тот же текст, что у проверки web (display-name.ts): правило одно, отказ identity — у поля имени.
      return fieldInvalid("name", displayName.nameInvalid);
    case "session_token_invalid":
    case "caller_forbidden":
    case "idempotency_key_reused":
    case "invalid_request":
    case "pii_key_unknown":
    case "reveal_purpose_invalid":
    // web передаёт сессию оператора всегда (revealForRegistry): отказ — ошибка контракта, а не человека.
    case "reveal_actor_required":
      return broken(code);
    default: {
      const unreachable: never = code;
      return broken(String(unreachable));
    }
  }
}

const isKnown = (code: string): code is IdentityErrorCode => (IDENTITY_ERROR_CODES as readonly string[]).includes(code);

/**
 * Обрыв связи или дедлайн: результат вызова неизвестен, изменяющий вызов можно повторить с тем же ключом идемпотентности.
 * Ответ identity с кодом ошибки (`ErrorDetail`) — не обрыв, даже если статус `Unavailable`.
 */
export function isTransient(err: unknown): boolean {
  if (err instanceof AppError) return false;
  const e = ConnectError.from(err);
  return (e.code === Code.Unavailable || e.code === Code.DeadlineExceeded) && e.findDetails(ErrorDetailSchema).length === 0;
}

/**
 * identity ответил кодом контракта (`ErrorDetail`): вызов отклонён, ничего не записано. Всё остальное (обрыв, дедлайн,
 * Internal или Unknown без детали — например, сброс потока HTTP/2 после коммита) — исход неизвестен.
 */
export function isCodedRefusal(err: unknown): boolean {
  if (err instanceof AppError) return false;
  return ConnectError.from(err).findDetails(ErrorDetailSchema).length > 0;
}

/**
 * Тексты отдельных кодов на месте вызова: один код контракта значит разное в разных методах (iin_taken у RecordPerson —
 * ИИН личности, у RegisterParty — ИИН/БИН стороны). Функция бросает `fail.*`.
 */
export type IdentityErrorOverrides = Partial<Record<IdentityErrorCode, () => never>>;

/** Ошибка вызова identity → `fail.*` с русским текстом. Всегда бросает. */
export function identityFailure(err: unknown, overrides: IdentityErrorOverrides = {}): never {
  if (err instanceof AppError) throw err;
  const e = ConnectError.from(err);
  const detail = e.findDetails(ErrorDetailSchema)[0];
  if (detail) {
    if (isKnown(detail.code)) {
      const override = overrides[detail.code];
      return override ? override() : byCode(detail.code, detail.params);
    }
    return broken(`unknown_code:${detail.code}`);
  }
  if (e.code === Code.Unavailable || e.code === Code.DeadlineExceeded) return fail.unavailable();
  return broken(`status:${Code[e.code] ?? "unknown"}`, err instanceof Error ? err : new Error(e.rawMessage));
}

/**
 * Обрыв связи или дедлайн: identity мог выполнить вызов, а ответ не дойти. Повтор — один, с тем же запросом (тот же
 * ключ идемпотентности): identity вернёт ответ первого вызова, а не отказ по лимиту или «уже указано». Любой отказ —
 * `identityFailure`.
 */
export async function retriedOnce<R>(call: () => Promise<R>, overrides: IdentityErrorOverrides = {}): Promise<R> {
  try {
    return await call();
  } catch (first) {
    if (!isTransient(first)) return identityFailure(first, overrides);
    try {
      return await call();
    } catch (second) {
      return identityFailure(second, overrides);
    }
  }
}
