import "server-only";
import { randomUUID } from "node:crypto";
import { ru } from "@/i18n/ru";
import { db, type Tx } from "@/platform/db";
import { AppError, type ErrorCode } from "@/platform/errors";
import { ownPerson, projectPerson } from "./projection";
import { identity } from "./remote";
import { retriedOnce, type IdentityErrorOverrides } from "./remote-errors";
import { currentSessionToken, type CurrentUser } from "./session";

const t = ru.identity.clientIdentity;

/** ФИО и ИИН человека — сторона договора, которая подписывает его своей ЭЦП. */
export type PersonIdentity = { fullName: string; iin: string };

type PersonField = keyof PersonIdentity;

/**
 * Метка ошибок личности (`details.source`): их ставят только `recordPersonIdentity` и `requirePersonIdentity`. Обёртки
 * действий первой строкой пропускают такие ошибки как есть (`isPersonError`) — к полям ФИО и ИИН формы, а не в «экран
 * устарел» или ошибку суммы. Ошибки RegisterParty (у них тоже поля fullName/iin) не помечены и идут своим путём.
 */
const PERSON_SOURCE = "person";

/** Ошибка личности: создана здесь (`details.source = "person"`). */
export function isPersonError(e: unknown): e is AppError {
  return e instanceof AppError && e.details?.["source"] === PERSON_SOURCE;
}

/**
 * Отказ «у человека нет ФИО и ИИН» (`requirePersonIdentity`): код, машинная причина (`details.reason`), текст и — если
 * `fieldErrors` — ошибки у недостающих полей ФИО и ИИН (форма с полями покажет их у полей, форма без полей раскроет их).
 */
export type PersonRefusal = { code: ErrorCode; reason: string; message: string; fieldErrors?: boolean };

/** Покупатель без ФИО и ИИН делает то, после чего оферта может стать обязательной: отказ — у его полей. */
export const IDENTITY_REQUIRED: PersonRefusal = { code: "VALIDATION", reason: "IDENTITY_REQUIRED", message: t.required, fieldErrors: true };

/** Мастер принимает цену покупателя, у которого нет ФИО и ИИН: сделки нет, мастеру — свой текст (полей у него нет). */
export const CLIENT_IDENTITY_MISSING: PersonRefusal = { code: "CONFLICT", reason: "CLIENT_IDENTITY_MISSING", message: t.clientMissing };

function refusalError(refusal: PersonRefusal, missing: Record<PersonField, boolean>): AppError {
  const fieldErrors = {
    ...(missing.fullName && { fullName: [t.fullNameRequired] }),
    ...(missing.iin && { iin: [t.iinRequired] }),
  };
  // Метка «person» — только у отказа с полями: его адресат — тот, кто вводит ФИО и ИИН.
  return new AppError(refusal.code, refusal.message, {
    reason: refusal.reason,
    ...(refusal.fieldErrors && { source: PERSON_SOURCE, fieldErrors }),
  });
}

/** IDENTITY_REQUIRED с ошибками у недостающих полей — для обработчика, которому не хватило ФИО (пришёл только ИИН). */
export function identityRequired(missing: Record<PersonField, boolean>): AppError {
  return refusalError(IDENTITY_REQUIRED, missing);
}

/** ФИО и ИИН человека уже в проекции (последние 4 цифры ИИН). При входе по SMS их нет: покупатель указывает их при оферте. */
export async function hasClientIdentity(userId: string): Promise<boolean> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { fullName: true, iinLast4: true } });
  return Boolean(u?.fullName && u.iinLast4);
}

/**
 * Проверка в транзакции вызывающего (requests: acceptPrice, proposePrice, agreeToContract) — до записей и до сделки: ФИО
 * и ИИН человека уже в проекции, иначе отказ `refusal` (IDENTITY_REQUIRED — самому человеку, CLIENT_IDENTITY_MISSING —
 * другой стороне). Записывает их `recordPersonIdentity` до транзакции.
 */
export async function requirePersonIdentity(tx: Tx, userId: string, refusal: PersonRefusal): Promise<void> {
  const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { fullName: true, iinLast4: true } });
  if (u.fullName && u.iinLast4) return;
  throw refusalError(refusal, { fullName: !u.fullName, iin: !u.iinLast4 });
}

/** Отказ RecordPerson → ошибка у поля с меткой «person»; код ответа (VALIDATION / CONFLICT / RATE_LIMITED) сохраняется. */
function atField(code: ErrorCode, field: PersonField, message: string): () => never {
  return () => {
    throw new AppError(code, message, { fieldErrors: { [field]: [message] }, source: PERSON_SOURCE });
  };
}

/** Все пять отказов RecordPerson — у полей формы (тексты ru.identity.clientIdentity). */
const RECORD_PERSON_REFUSALS: IdentityErrorOverrides = {
  full_name_invalid: atField("VALIDATION", "fullName", t.fullNameInvalid),
  iin_invalid: atField("VALIDATION", "iin", t.iinInvalid),
  iin_taken: atField("CONFLICT", "iin", t.iinTaken),
  person_already_recorded: atField("CONFLICT", "iin", t.alreadySet),
  person_too_many_attempts: atField("RATE_LIMITED", "iin", t.tooMany),
};

/**
 * ФИО и ИИН — в identity (RecordPerson в сессии этого браузера), ответ — в проекцию; ДО транзакции вызывающего: запись в
 * identity нельзя откатить вместе с ней, поэтому вызывающий сначала проверяет чтением, что его шаг пройдёт (запись
 * необратима). Уже указаны — ничего не делает: переданные повторно данные не пишутся. Ключ идемпотентности — один на
 * попытку: обрыв связи повторяется с ним же, и identity отвечает тем же, а не вторым эффектом; тот же ИИН ещё раз — тот же
 * ответ (двойная отправка формы безопасна). Формат, «ИИН занят», «уже указаны» и лимит попыток (5 в час) проверяет
 * identity; отказы — у полей формы, с меткой «person». Подписант исполнителя сюда не пишется — он свойство профиля
 * исполнителя (ADR-003).
 */
export async function recordPersonIdentity(user: Pick<CurrentUser, "id">, input: PersonIdentity): Promise<void> {
  if (await hasClientIdentity(user.id)) return;
  const sessionToken = await currentSessionToken();
  const request = { sessionToken, fullName: input.fullName, iin: input.iin, idempotencyKey: randomUUID() };
  const res = await retriedOnce(() => identity().recordPerson(request), RECORD_PERSON_REFUSALS);
  await projectPerson(ownPerson(user.id, res.person));
}
