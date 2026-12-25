import "server-only";
import { randomUUID } from "node:crypto";
import { ru } from "@/i18n/ru";
import { recordAudit } from "@/modules/audit";
import { db, transaction, type Db, type Tx } from "@/platform/db";
import { AppError, type ErrorCode } from "@/platform/errors";
import { ownPerson, projectPerson } from "./projection";
import { identity } from "./remote";
import { retriedOnce, type IdentityErrorOverrides } from "./remote-errors";
import { actorOf, currentSessionToken, type CurrentUser } from "./session";

const t = ru.identity.clientIdentity;

/** ФИО и ИИН человека — сторона договора, которая подписывает его своей ЭЦП. */
export type PersonIdentity = { fullName: string; iin: string };

type PersonField = keyof PersonIdentity;

/**
 * Метка ошибок личности (`details.source`): их ставят только `recordPersonIdentity`, `correctPersonIdentity`,
 * `identityLocked` и `requirePersonIdentity`. Обёртки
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

/**
 * Можно ли человеку самому исправить записанные ФИО и ИИН (ADR-021): анкеты мастера нет или её отклонили, документы не
 * подтверждены, и ни в одной его сделке этих данных нет — ни как у покупателя, ни как у мастера. Отменённая до оферты
 * сделка не мешает: оферта не заключена, её документ силы не получил. Про сделки знает только web. «Документы на проверке» в проекции не
 * отличить от «не поданы» (оба PENDING) — их различает identity (person_locked).
 */
export async function canCorrectIdentity(userId: string, client: Db = db): Promise<boolean> {
  const deal = await client.deal.findFirst({
    where: { OR: [{ clientId: userId }, { executor: { userId } }], NOT: { status: "CANCELLED", signedAt: null } },
    select: { id: true },
  });
  if (deal) return false;
  const profile = await client.executorProfile.findUnique({ where: { userId }, select: { status: true, kycStatus: true } });
  return !profile || (profile.status === "REJECTED" && profile.kycStatus !== "VERIFIED");
}

/** Отказ «сейчас не изменить» — у поля, которое меняли: новый ИИН или только ФИО. */
export function identityLocked(field: PersonField): AppError {
  return new AppError("CONFLICT", t.locked, { fieldErrors: { [field]: [t.locked] }, source: PERSON_SOURCE });
}

/** Новые ФИО и ИИН; `iin: null` — ИИН прежний. */
export type IdentityCorrection = { fullName: string; iin: string | null };

/**
 * Исправить записанные ФИО и ИИН (CorrectPerson в сессии этого браузера, ADR-021), ответ — в проекцию; ДО транзакции
 * вызывающего, как `recordPersonIdentity`. Нельзя (`canCorrectIdentity`) — отказ `identityLocked` без вызова identity. Те же
 * данные identity принимает без записи и без попытки; новый ИИН — та же попытка из пяти в час, что и первая запись.
 *
 * Проверка и вызов identity — под блокировкой строк человека и его профиля: вставка сделки ссылается на них и ждёт, пока
 * исправление не закончится (оферта выйдет уже с новым ИИН), а исправление ждёт начатую сделку и получает отказ. Иначе в
 * оферте остался бы прежний ИИН, а подпись сверялась бы с новым.
 *
 * Журнал web (`executor.identity_corrected`) — какие поля исправлены, без значений: оператор видит в истории карточки, что
 * сверить заново.
 */
export async function correctPersonIdentity(user: Pick<CurrentUser, "id">, input: IdentityCorrection): Promise<void> {
  const field: PersonField = input.iin === null ? "fullName" : "iin";
  const sessionToken = await currentSessionToken();
  const request = { sessionToken, fullName: input.fullName, iin: input.iin ?? "", idempotencyKey: randomUUID() };
  const refusals: IdentityErrorOverrides = {
    ...RECORD_PERSON_REFUSALS,
    person_locked: () => {
      throw identityLocked(field);
    },
  };
  await transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "ExecutorProfile" WHERE "userId" = ${user.id} FOR UPDATE`;
    if (!(await canCorrectIdentity(user.id, tx))) throw identityLocked(field);
    const { fullName: before } = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { fullName: true } });
    const res = await retriedOnce(() => identity().correctPerson(request), refusals);
    const corrected = ownPerson(user.id, res.person);
    await projectPerson(corrected, tx);
    const fields = [...(corrected.fullName !== before ? ["fullName"] : []), ...(input.iin !== null ? ["iin"] : [])];
    const profile = await tx.executorProfile.findUnique({ where: { userId: user.id }, select: { id: true } });
    await recordAudit(tx, {
      actor: actorOf({ id: user.id, role: "EXECUTOR" }),
      action: "executor.identity_corrected",
      entity: { type: "user", id: user.id },
      scope: profile ? `executor:${profile.id}` : `user:${user.id}`,
      meta: { fields },
    });
  });
}
