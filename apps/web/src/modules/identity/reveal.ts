import "server-only";
import {
  LegalForm as ProtoLegalForm,
  RevealPurpose,
  SigningSide,
  type PartyDetails as ProtoPartyDetails,
} from "@/gen/senim/identity/v1/identity_pb";
import type { LegalForm } from "@/generated/prisma/enums";
import { db, type Db } from "@/platform/db";
import { fail } from "@/platform/errors";
import { logger } from "@/platform/logger";
import { legalFormFromProto } from "./projection";
import { identity } from "./remote";
import { retriedOnce } from "./remote-errors";
import { currentSessionToken, type CurrentUser } from "./session";

/**
 * Открытые ПДн сторон сделки из identity (RevealPartyDetails) — единственный путь к полным ИИН, БИН и IBAN в web: договор,
 * расписка на раскрытие, выплата мастеру и «сертификат» mock-ЭЦП. Значения не логировать и не показывать в интерфейсе;
 * исключение — сверка данных оператором по нажатию (revealForOperator, ADR-021).
 *
 * identity раскрывает любого пользователя любому вызову web, поэтому права проверяет web до вызова: раскрываются только
 * стороны сделки `referenceId` (заказчик и исполнитель), действующее лицо — её сторона или оператор. Действующее лицо
 * указывается всегда: пользователь передаёт свою сессию (у оператора identity требует пройденный второй фактор и пишет его
 * в аудит pii.revealed); "system" — действует сам web (`service:web`), только на системных путях без пользователя.
 */
export type RevealPurposeName = "CONTRACT" | "RELEASE_RECEIPT" | "PAYOUT";

/**
 * Открытые реквизиты человека и его стороны; null — не указано. Телефон и подтверждённый e-mail identity отдаёт только для
 * реестра субмерчантов (revealForRegistry); у прочих целей они null.
 */
export type PartyDetails = {
  userId: string;
  fullName: string | null;
  iin: string | null;
  legalForm: LegalForm | null;
  legalName: string | null;
  binIin: string | null;
  signerFullName: string | null;
  signerIin: string | null;
  payoutIban: string | null;
  phone: string | null;
  email: string | null;
};

const PURPOSE: Record<RevealPurposeName, RevealPurpose> = {
  CONTRACT: RevealPurpose.CONTRACT,
  RELEASE_RECEIPT: RevealPurpose.RELEASE_RECEIPT,
  PAYOUT: RevealPurpose.PAYOUT,
};

const orNull = (s: string) => (s === "" ? null : s);

/** Ответ identity о человеке → открытые реквизиты web. */
function detailsOf(p: ProtoPartyDetails): PartyDetails {
  return {
    userId: p.userId,
    fullName: orNull(p.fullName),
    iin: orNull(p.iin),
    legalForm: p.legalForm === ProtoLegalForm.UNSPECIFIED ? null : legalFormFromProto(p.legalForm),
    legalName: orNull(p.legalName),
    binIin: orNull(p.binIin),
    signerFullName: orNull(p.signerFullName),
    signerIin: orNull(p.signerIin),
    payoutIban: orNull(p.payoutIban),
    phone: orNull(p.phone),
    email: orNull(p.email),
  };
}

/** Ответ о пользователе, которого не спрашивали, — сбой контракта: ничего не отдаём. */
function onlyAsked(parties: readonly ProtoPartyDetails[], userIds: readonly string[]): void {
  if (parties.every((p) => userIds.includes(p.userId))) return;
  logger.error("identity.call_rejected", { reason: "reveal_of_other_user" });
  fail.unavailable();
}

/** Стороны сделки (id пользователей заказчика и исполнителя); нет сделки — пусто. */
async function dealParties(client: Db, dealId: string): Promise<Set<string>> {
  const deal = await client.deal.findUnique({ where: { id: dealId }, select: { clientId: true, executor: { select: { userId: true } } } });
  return new Set(deal ? [deal.clientId, deal.executor.userId] : []);
}

/**
 * Кто раскрывает: пользователь (его сессия уходит в identity) или "system" — сам web без пользователя (выпуск оферты
 * системой в createDeal, «сертификат» mock-подписи после проверки подписанта, фоновая выплата). Обязателен: пропущенное
 * действующее лицо не должно молча становиться service:web на пути пользователя.
 */
export type RevealActor = CurrentUser | "system";

/**
 * Раскрыть реквизиты сторон сделки `referenceId` для цели `purpose`. Пользователь, которого identity не знает, в ответ не
 * попадает. `client` — транзакция, в которой создана сделка (оферта выпускается в транзакции createDeal); по умолчанию — `db`.
 * Не сторона сделки среди `userIds`, действующее лицо не сторона и не оператор, сделки нет — FORBIDDEN без вызова identity.
 */
export async function revealParties(
  userIds: string[],
  purpose: RevealPurposeName,
  referenceId: string,
  actor: RevealActor,
  client: Db = db,
): Promise<Map<string, PartyDetails>> {
  const parties = await dealParties(client, referenceId);
  const user = actor === "system" ? null : actor;
  const allowedActor = !user || user.role === "OPERATOR" || parties.has(user.id);
  if (userIds.length === 0 || !userIds.every((id) => parties.has(id)) || !allowedActor) {
    logger.warn("identity.reveal_refused", { purpose, referenceId, actorId: user?.id ?? "system" });
    return fail.forbidden();
  }
  const actorSessionToken = user ? await currentSessionToken() : "";
  const request = { actorSessionToken, userIds, purpose: PURPOSE[purpose], referenceId };
  const res = await retriedOnce(() => identity().revealPartyDetails(request));
  onlyAsked(res.parties, userIds);
  // Телефон и e-mail identity отдаёт только реестру; здесь они не нужны и не уходят дальше.
  return new Map(res.parties.map((p) => [p.userId, { ...detailsOf(p), phone: null, email: null }]));
}

/** Сколько субъектов identity раскрывает одним вызовом (maxRevealUsers в reveal.go). */
const REVEAL_BATCH = 50;

/**
 * Реестр субмерчантов для платёжного партнёра (ADR-017): открытые реквизиты, телефон и подтверждённый e-mail мастеров
 * `userIds` — пачками по 50, ссылка `registry:<exportId>` (identity пишет её в pii.revealed каждого). Только оператор
 * (FORBIDDEN без вызова identity); его сессия уходит в identity, а тот сам проверяет роль и второй фактор
 * (reveal_actor_required, role_forbidden, mfa_required). Пользователь, которого identity не знает, в ответ не попадает.
 * Значения не логировать и не показывать: они идут только в файл.
 */
export async function revealForRegistry(actor: CurrentUser, userIds: string[], exportId: string): Promise<PartyDetails[]> {
  if (actor.role !== "OPERATOR") return fail.forbidden();
  if (userIds.length === 0) return [];
  const actorSessionToken = await currentSessionToken();
  const referenceId = `registry:${exportId}`;
  const out: PartyDetails[] = [];
  for (let i = 0; i < userIds.length; i += REVEAL_BATCH) {
    const batch = userIds.slice(i, i + REVEAL_BATCH);
    const request = { actorSessionToken, userIds: batch, purpose: RevealPurpose.SUBMERCHANT_REGISTRY, referenceId };
    const res = await retriedOnce(() => identity().revealPartyDetails(request));
    onlyAsked(res.parties, batch);
    out.push(...res.parties.map(detailsOf));
  }
  return out;
}

/**
 * Сверка данных оператором (ADR-021): ФИО, ИИН и реквизиты одного пользователя — по нажатию оператора, а не вместе со
 * страницей. Только оператор (FORBIDDEN без вызова identity); его сессия уходит в identity, а тот сам проверяет роль и
 * второй фактор и пишет pii.revealed со ссылкой `check:<checkId>`. Счёта, телефона и e-mail в ответе нет. Пользователя
 * identity не знает — null. Значения не логировать; показывать только этому оператору.
 */
export async function revealForOperator(actor: CurrentUser, userId: string, checkId: string): Promise<PartyDetails | null> {
  if (actor.role !== "OPERATOR") return fail.forbidden();
  const actorSessionToken = await currentSessionToken();
  const request = { actorSessionToken, userIds: [userId], purpose: RevealPurpose.OPERATOR_CHECK, referenceId: `check:${checkId}` };
  const res = await retriedOnce(() => identity().revealPartyDetails(request));
  onlyAsked(res.parties, [userId]);
  const party = res.parties[0];
  return party ? { ...detailsOf(party), payoutIban: null, phone: null, email: null } : null;
}

/** За какую сторону сделки подписывают документ ЭЦП. */
export type SigningSideName = "CLIENT" | "EXECUTOR";

/**
 * Совпадает ли ИИН сертификата ЭЦП с подписантом пользователя на стороне `side` (VerifySignerIin): заказчик — ИИН личности,
 * исполнитель — директор ТОО или ИИН стороны ИП и самозанятого. identity сверяет слепые индексы и отвечает только да/нет.
 */
export async function verifySignerIin(userId: string, iin: string, side: SigningSideName): Promise<boolean> {
  const request = { userId, iin, side: side === "CLIENT" ? SigningSide.CLIENT : SigningSide.EXECUTOR };
  const res = await retriedOnce(() => identity().verifySignerIin(request));
  return res.matches;
}
