import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { OfferStatus, PreContractFlow } from "@/generated/prisma/enums";
import { actorOf, isWorkingMaster, type CurrentUser } from "@/modules/identity";
import { notify } from "@/modules/notifications";
import { recordAudit, type AuditInput } from "@/modules/audit";
import { ru } from "@/i18n/ru";
import type { Db, Tx } from "@/platform/db";
import { fail } from "@/platform/errors";
import { isEnabled } from "@/platform/features";

/**
 * Права и общие помощники сервиса. Защита от IDOR: заказчик находит только свои заявки,
 * исполнитель — только видимые ему заявки и свои отклики; чужое — «не найдено».
 */

const e = ru.requests.errors;

export function requireClient(user: CurrentUser): void {
  if (user.role !== "CLIENT") fail.forbidden();
}

/**
 * Покупатель, который может завести новый заказ: черновик, отправка, «показать всем», повтор, приглашение мастера (ADR-023).
 * Мастеру в деле — отказ; прежние заказы он доводит до конца (`requireClient`). Статус анкеты — из БД под общей блокировкой
 * строки человека: подача анкеты берёт её же `FOR UPDATE` (identity, `register`), поэтому анкета и отправка заявки идут по
 * очереди. `FOR SHARE`, а не `FOR UPDATE`: вставкам со ссылкой на человека (уведомления, сделки) она не мешает.
 */
export async function requireOrderer(tx: Tx, user: CurrentUser): Promise<void> {
  requireClient(user);
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR SHARE`;
  const profile = await tx.executorProfile.findUnique({ where: { userId: user.id }, select: { status: true } });
  if (isWorkingMaster(profile)) fail.forbidden(ru.oneRole.errors.masterCannotOrder);
}

/**
 * Сценарий до договора заявки — для его шагов (выбор без торга, замер, залог, проект, замер площадки, ADR-005).
 * Флаг preContractFlows выключен — шагов нет (FORBIDDEN); заявка идёт путём ТЗ (торг → оферта) — CONFLICT.
 */
export function preContractFlow(r: { preContractFlow: PreContractFlow | null }): PreContractFlow {
  if (!isEnabled("preContractFlows")) return fail.forbidden(e.preContractOff);
  return r.preContractFlow ?? fail.conflict(e.notPreContract);
}

export type ExecutorRow = {
  id: string;
  userId: string;
  publicNumber: number;
  segment: "ECONOMY" | "COMFORT" | "PREMIUM" | null;
  measurementTerms: "FREE" | "INCLUDED" | "FEE_IF_NO_DEAL";
  measurementFee: number | null;
};

/** Подтверждённый оператором исполнитель (статус и сегмент — из БД, а не из сессии). */
export async function loadExecutor(tx: Db, user: CurrentUser): Promise<ExecutorRow> {
  if (user.role !== "EXECUTOR" || !user.executor) return fail.forbidden();
  const p = await tx.executorProfile.findUnique({
    where: { id: user.executor.id },
    select: { id: true, userId: true, publicNumber: true, segment: true, status: true, measurementTerms: true, measurementFee: true },
  });
  if (!p || p.userId !== user.id || p.status !== "APPROVED") return fail.forbidden(e.notApproved);
  return p;
}

const requestWithType = { furnitureType: { select: { name: true } } } satisfies Prisma.RequestInclude;
export type RequestWithType = Prisma.RequestGetPayload<{ include: typeof requestWithType }>;

/** Своя заявка заказчика. */
export async function loadOwnRequest(tx: Db, user: CurrentUser, requestId: string): Promise<RequestWithType> {
  requireClient(user);
  const r = await tx.request.findFirst({ where: { id: requestId, clientId: user.id }, include: requestWithType });
  return r ?? fail.notFound(e.notFound);
}

/** Название заявки для списков и уведомлений: тип из справочника или свой вариант. */
export function requestTitle(r: { furnitureType: { name: string } | null; customType: string | null }): string {
  return r.furnitureType?.name ?? r.customType ?? ru.requests.untitled;
}

export const requestScope = (requestId: string) => `request:${requestId}`;

/** Событие журнала заявки от имени пользователя. */
export function auditByUser(tx: Db, user: CurrentUser, requestId: string, input: Omit<AuditInput, "actor" | "scope">) {
  return recordAudit(tx, { ...input, actor: actorOf(user), scope: requestScope(requestId) });
}

/**
 * Заявка закрылась для остальных откликов (выбран отклик или принята цена): их отправленные отклики → `to`
 * (статус — из таблицы переходов вызывающего), их мастерам — «выбран другой отклик». Возвращает id отклонённых.
 */
export async function declineOtherOffers(tx: Db, r: RequestWithType, keepOfferId: string, to: OfferStatus): Promise<string[]> {
  const others = await tx.offer.findMany({
    where: { requestId: r.id, status: "SENT", id: { not: keepOfferId } },
    select: { id: true, executor: { select: { userId: true } } },
  });
  await tx.offer.updateMany({ where: { id: { in: others.map((o) => o.id) }, status: "SENT" }, data: { status: to } });
  const n = ru.requests.notify.offerDeclined;
  for (const o of others) {
    await notify(tx, { userId: o.executor.userId, kind: "offer.declined", title: n.title, body: n.body(ru.requests.notify.requestLine(requestTitle(r), r.number, r.city)), link: links.executor(r.id) });
  }
  return others.map((o) => o.id);
}

/** Ссылки в уведомлениях (совпадают с маршрутами экранов и сидом). */
export const links = {
  client: (requestId: string) => `/requests/${requestId}`,
  offer: (requestId: string, offerId: string) => `/requests/${requestId}/offers/${offerId}`,
  executor: (requestId: string) => `/executor/requests/${requestId}`,
};
