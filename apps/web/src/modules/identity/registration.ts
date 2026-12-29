import "server-only";
import { randomUUID } from "node:crypto";
import type { Party } from "@/gen/senim/identity/v1/identity_pb";
import { ru } from "@/i18n/ru";
import { recordAudit } from "@/modules/audit";
import { notify, notifyOperators } from "@/modules/notifications";
import { db, transaction, type Tx } from "@/platform/db";
import { AppError, expectOneUpdated, fail } from "@/platform/errors";
import { enforceRateLimit } from "@/platform/rate-limit";
import type { ReviewExecutorRegistration } from "./index";
import { rejectKycWithRegistration } from "./kyc";
import { assertNoOpenOrders } from "./one-role";
import { canCorrectIdentity, correctPersonIdentity, identityLocked, identityRequired, isPersonError, recordPersonIdentity } from "./person-identity";
import { legalFormToProto, ownParty, partyColumns, projectParty, projectUser, type PartyColumns } from "./projection";
import { identity } from "./remote";
import { retriedOnce } from "./remote-errors";
import type { ExecutorRegistrationInput } from "./registration-schema";
import { EXECUTOR_REGISTRATION_PATH } from "./return-to";
import { actorOf, currentSessionToken, grantRole, type CurrentUser } from "./session";
import { isStaffRole } from "./roles";

export { executorRegistrationSchema, type ExecutorRegistrationInput, type ExecutorSigner } from "./registration-schema";

const t = ru.identity.registration;
const person = ru.identity.clientIdentity;

/** Ответ «ИИН/БИН уже зарегистрирован» раскрывает, кто исполнитель: перебор ограничен 5 попытками в час на пользователя. */
const REGISTRATION_LIMIT = { limit: 5, windowSec: 3600 };

const entityOf = (profileId: string) => ({ entity: { type: "executor", id: profileId }, scope: `executor:${profileId}` });

/**
 * Поля анкеты, которые остаются в web: город и опыт. Реквизиты — проекция стороны identity (partyColumns). Район и адрес
 * мастерской не пишутся (ADR-016): у мастера только город; прежние значения колонок остаются как есть.
 */
const localColumns = (input: ExecutorRegistrationInput) => ({
  city: input.city,
  yearsExperience: input.yearsExperience,
});

/** Профиль: новый или повторная подача после отказа (тот же профиль снова PENDING). */
async function upsertPendingProfile(tx: Tx, userId: string, input: ExecutorRegistrationInput, party: Party): Promise<string> {
  const existing = await tx.executorProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!existing) return (await tx.executorProfile.create({ data: { userId, ...partyColumns(party), ...localColumns(input) }, select: { id: true } })).id;
  // Подать снова можно только после отказа: PENDING и APPROVED не обновятся — конфликт.
  const resubmitted = await tx.executorProfile.updateMany({
    where: { id: existing.id, status: "REJECTED" },
    data: { ...localColumns(input), status: "PENDING", submittedAt: new Date(), rejectReason: null, reviewedAt: null },
  });
  expectOneUpdated(resubmitted, t.errors.alreadyRegistered);
  await projectParty(party, tx);
  return existing.id;
}

/**
 * Регистрация исполнителя (как «роль, потом профиль» плана 2), по шагам:
 *  1. анкета ещё не подана (assertCanSubmit) и у человека нет незаконченных заказов покупателя (assertNoOpenOrders, ADR-023);
 *  2. проверки без вызовов и без траты попытки лимита: подтверждённая почта (EMAIL_REQUIRED) и, у самозанятого и ИП, что
 *     делать с ФИО и ИИН личности (`personStep`);
 *  3. лимит попыток;
 *  4. ФИО (подписант: у самозанятого наименование, у ИП владелец) и свой ИИН — в личность: первый раз (recordPersonIdentity)
 *     или исправление уже записанных (correctPersonIdentity, ADR-021); ошибки — у полей анкеты;
 *  5. роль EXECUTOR добавляется к выданным в identity (CLIENT не снимается: с ней человек видит прежние заказы, ADR-004, ADR-023), затем реквизиты —
 *     RegisterParty (ИИН/БИН и ИИН подписанта шифрует и проверяет на занятость identity; ИИН ИП и самозанятого — из
 *     личности), затем транзакция web: профиль PENDING с городом, опытом и проекцией стороны, аудит и уведомление каждому
 *     оператору.
 * Шифртекстов и HMAC web не пишет; полный ИИН — только в запросах identity. Подписант — свойство стороны (ADR-003).
 * Активную роль сессии переключает вызывающий (switchRole) — сервис о cookie не знает.
 */
export async function registerExecutor(user: CurrentUser, input: ExecutorRegistrationInput): Promise<{ profileId: string }> {
  if (isStaffRole(user.role)) return fail.forbidden(t.errors.operator);
  await assertCanSubmit(user.id);
  await assertNoOpenOrders(user.id);
  if (!user.emailVerified) throw new AppError("VALIDATION", t.errors.emailRequired, { reason: "EMAIL_REQUIRED" });
  const writePerson = await personStep(user, input);
  await enforceRateLimit(`registration:user:${user.id}`, REGISTRATION_LIMIT, t.errors.tooMany);
  await writePerson?.();
  // Роль выдаётся в identity до реквизитов и транзакции старой базы: GrantRole идемпотентен по существу (роль уже есть —
  // granted=false), повтор безопасен; RegisterParty без роли identity отклонит. Роль уже есть в проекции (прежняя
  // попытка, подача после отказа) — вызов не нужен.
  if (!user.roles.includes("EXECUTOR")) await grantRole("EXECUTOR");
  const party = await registerParty(user, input);
  return register(user, input, party);
}

/**
 * Что записать в личность до реквизитов или `null` — ничего. Только у самозанятого и ИП: они работают по своему ИИН, у ТОО
 * подписант — директор. ИИН личности ещё нет — записать ФИО и `ownIin` (без него — отказ у поля). Уже есть — исправить, если
 * в анкете новый ИИН или другое ФИО: иначе опечатка первой анкеты осталась бы навсегда (ADR-021). Исправить нельзя (сделка,
 * документы на проверке) — новый ИИН отклоняется, а другое ФИО идёт только в подписанта, как раньше.
 */
async function personStep(user: CurrentUser, input: ExecutorRegistrationInput): Promise<(() => Promise<void>) | null> {
  if (input.legalForm === "TOO") return null;
  const { legalForm, ownIin = null } = input;
  const { fullName } = input.signer;
  if (!user.iinLast4) {
    // Отказ личности (метка «person»): v2Failure пропускает его к полю как есть.
    if (ownIin === null) throw atAnketaFields(identityRequired({ fullName: false, iin: true }), legalForm, person.iinRequired);
    return () => withAnketaFields(legalForm, recordPersonIdentity(user, { fullName, iin: ownIin }));
  }
  if (ownIin === null && fullName === user.fullName) return null;
  if (await canCorrectIdentity(user.id)) return () => withAnketaFields(legalForm, correctPersonIdentity(user, { fullName, iin: ownIin }));
  if (ownIin !== null) throw atAnketaFields(identityLocked("iin"), legalForm);
  return null;
}

/**
 * Ошибка личности (ключи `fullName`/`iin`) → те же тексты у полей анкеты: ИИН — у `ownIin`, ФИО — там, где его вводят
 * (самозанятый — наименование, ИП — владелец). Код и метка «person» сохраняются.
 */
function atAnketaFields(e: AppError, legalForm: "SELF_EMPLOYED" | "IP", message = e.message): AppError {
  const nameField = legalForm === "SELF_EMPLOYED" ? "legalName" : "ownerName";
  const fields = (e.details?.["fieldErrors"] ?? {}) as Record<string, string[]>;
  const fieldErrors = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key === "iin" ? "ownIin" : key === "fullName" ? nameField : key, value]));
  return new AppError(e.code, message, { ...e.details, fieldErrors });
}

/** Запись личности из анкеты: отказы identity — у полей анкеты. */
async function withAnketaFields(legalForm: "SELF_EMPLOYED" | "IP", write: Promise<void>): Promise<void> {
  try {
    await write;
  } catch (e) {
    throw isPersonError(e) ? atAnketaFields(e, legalForm) : e;
  }
}

/**
 * Подать анкету можно без профиля или после отказа (Ruling T). Профиль на проверке или подтверждён — CONFLICT до любого
 * вызова identity: иначе RegisterParty перезаписал бы реквизиты (KYC ещё не подана), а web ответил бы «уже подали».
 * Гонку двух отправок закрывает условный переход в транзакции (upsertPendingProfile).
 */
async function assertCanSubmit(userId: string): Promise<void> {
  const profile = await db.executorProfile.findUnique({ where: { userId }, select: { status: true } });
  if (profile && profile.status !== "REJECTED") fail.conflict(t.errors.alreadyRegistered);
}

/**
 * Реквизиты — в identity (RegisterParty в сессии этого браузера). Ключ идемпотентности — один на попытку формы: обрыв
 * связи повторяется с ним же. ИИН ИП и самозанятого сюда не передаётся: identity берёт ИИН личности (его записал шаг 4
 * registerExecutor или он был записан раньше). Повторная анкета
 * после отказа перезаписывает реквизиты, пока KYC не подана или отклонена (Ruling T). «ИИН/БИН занят»
 * здесь — текст о реквизитах, а не об ИИН личности.
 */
async function registerParty(user: Pick<CurrentUser, "id">, input: ExecutorRegistrationInput): Promise<Party> {
  const sessionToken = await currentSessionToken();
  const request = {
    sessionToken,
    legalForm: legalFormToProto(input.legalForm),
    legalName: input.legalName,
    binIin: input.binIin,
    signerFullName: input.signer.fullName,
    signerIin: input.signer.iin ?? "",
    idempotencyKey: randomUUID(),
  };
  const res = await retriedOnce(() => identity().registerParty(request), { iin_taken: () => fail.conflict(t.errors.binIinTaken) });
  return ownParty(user.id, res.party);
}

/** Реквизиты исполнителя, которого добавляет оператор (operator.addExecutor): телефон и анкета без адреса. */
export type ProvisionExecutorInput = Pick<ExecutorRegistrationInput, "legalForm" | "legalName" | "binIin" | "signer"> & { phone: string };

const operatorErrors = ru.operator.errors;

/**
 * operator → identity: «Добавить исполнителя». ProvisionExecutor в сессии оператора (нужна пройденная вторая ступень —
 * иначе MFA_REQUIRED) создаёт пользователя по телефону с ролью EXECUTOR или добавляет роль существующему и записывает
 * реквизиты; ответ — в проекцию `User` (тот же id). Профиль исполнителя создаёт вызывающий в своей транзакции из
 * возвращённых столбцов (partyColumns): сегмент и пометка «добавлен оператором» — данные web. Ключ — на попытку формы.
 */
export async function provisionExecutor(operator: CurrentUser, input: ProvisionExecutorInput): Promise<{ userId: string; party: PartyColumns }> {
  if (operator.role !== "OPERATOR") return fail.forbidden();
  const sessionToken = await currentSessionToken();
  const request = {
    sessionToken,
    phone: input.phone,
    legalForm: legalFormToProto(input.legalForm),
    legalName: input.legalName,
    binIin: input.binIin,
    signerFullName: input.signer.fullName,
    signerIin: input.signer.iin ?? "",
    idempotencyKey: randomUUID(),
  };
  const res = await retriedOnce(() => identity().provisionExecutor(request), {
    iin_taken: () => fail.conflict(operatorErrors.binIinTaken),
    party_exists: () => fail.conflict(operatorErrors.partyExists),
    role_forbidden: () => fail.conflict(operatorErrors.staffPhone),
    user_blocked: () => fail.conflict(operatorErrors.phoneBlocked),
  });
  if (!res.user) return fail.unavailable(ru.common.errors.generic);
  const party = ownParty(res.user.id, res.party);
  await projectUser(res.user);
  return { userId: res.user.id, party: partyColumns(party) };
}

function register(user: CurrentUser, input: ExecutorRegistrationInput, party: Party): Promise<{ profileId: string }> {
  return transaction(async (tx) => {
    // Блокировка строки пользователя: двойная отправка формы выполняется последовательно.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
    // Заявку могли отправить после первой проверки (requests, requireOrderer берёт ту же строку): решает эта, под блокировкой.
    await assertNoOpenOrders(user.id, tx);

    const profileId = await upsertPendingProfile(tx, user.id, input, party);
    // Роль EXECUTOR уже выдана в identity (registerExecutor) и записана в проекцию: строка пользователя блокируется выше с ней.
    await recordAudit(tx, {
      actor: actorOf({ id: user.id, role: "EXECUTOR" }),
      action: "executor.registered",
      ...entityOf(profileId),
      after: { status: "PENDING", legalForm: input.legalForm },
    });
    await notifyOperators(tx, {
      kind: "registration.pending",
      title: t.notifyOperator.title,
      body: t.notifyOperator.body(t.legalForms[input.legalForm], input.legalName),
      link: `/operator/executors/${profileId}`,
    });
    return { profileId };
  });
}

export type MyRegistration = {
  status: "PENDING" | "APPROVED" | "REJECTED";
  legalForm: ExecutorRegistrationInput["legalForm"];
  legalName: string;
  binIinLast4: string;
  /** Город и опыт прошлой анкеты: после отказа их не вводят второй раз. */
  city: string;
  yearsExperience: number;
  rejectReason: string | null;
};

/** Статус своей регистрации для экрана исполнителя (ИИН/БИН — только последние 4 цифры). */
export async function getMyRegistration(user: CurrentUser): Promise<MyRegistration | null> {
  if (!user.executor) return null;
  return db.executorProfile.findUnique({
    where: { id: user.executor.id },
    select: { status: true, legalForm: true, legalName: true, binIinLast4: true, city: true, yearsExperience: true, rejectReason: true },
  });
}

/**
 * operator → identity: подтверждение (с сегментом) или отказ (с причиной) регистрации в статусе PENDING. `submittedAt` —
 * подача, которую видел оператор: мастер отправил анкету заново с другими данными — CONFLICT, решение не ложится на то, чего
 * оператор не видел (ADR-021). С отказом отклоняются и документы мастера (`rejectKycWithRegistration`): иначе исправить
 * анкету нельзя.
 */
export const reviewExecutorRegistration: ReviewExecutorRegistration = async (operator, profileId, decision, submittedAt) => {
  if (operator.role !== "OPERATOR") fail.forbidden();
  const reason = decision.approve ? null : decision.reason.trim();
  if (reason === "") fail.validation(t.errors.rejectReason);

  await transaction(async (tx) => {
    const profile = await tx.executorProfile.findUnique({ where: { id: profileId }, select: { userId: true, segment: true } });
    if (!profile) return fail.notFound();

    const now = new Date();
    const data = decision.approve
      ? { status: "APPROVED" as const, segment: decision.segment, reviewedAt: now }
      : { status: "REJECTED" as const, rejectReason: reason, reviewedAt: now };
    expectOneUpdated(await tx.executorProfile.updateMany({ where: { id: profileId, status: "PENDING", submittedAt }, data }), t.errors.alreadyReviewed);

    await recordAudit(tx, {
      actor: actorOf(operator),
      action: decision.approve ? "executor.approved" : "executor.rejected",
      ...entityOf(profileId),
      before: { status: "PENDING", segment: profile.segment },
      after: decision.approve ? { status: "APPROVED", segment: decision.segment } : { status: "REJECTED" },
      meta: reason ? { reason } : undefined,
    });
    await notify(
      tx,
      decision.approve
        ? { userId: profile.userId, kind: "registration.approved", title: t.notifyExecutor.approvedTitle, body: t.notifyExecutor.approvedBody, link: "/executor/requests" }
        : { userId: profile.userId, kind: "registration.rejected", title: t.notifyExecutor.rejectedTitle, body: t.notifyExecutor.rejectedBody(reason ?? ""), link: EXECUTOR_REGISTRATION_PATH },
    );
    if (reason !== null) await rejectKycWithRegistration(tx, profile.userId, reason);
  });
};
