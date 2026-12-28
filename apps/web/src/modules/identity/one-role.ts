import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { ru } from "@/i18n/ru";
import { db, type Db } from "@/platform/db";
import { fail } from "@/platform/errors";
import { isWorkingMaster } from "./roles";
import type { CurrentUser } from "./session";

/**
 * Одна роль для новых заказов (ADR-023): мастер не заказывает (`isWorkingMaster`, запрет — requests, `requireOrderer`), а
 * покупатель с незаконченными заказами не подаёт анкету мастера. Выданные роли никто не снимает: прежние заказы и сделки
 * человек доводит до конца в той роли, в которой начал.
 */

/** Незаконченный заказ: заявка отправлена и не закрыта, либо её сделка не дошла до конечного статуса. Черновик — не заказ. */
const OPEN_ORDER = {
  OR: [
    { status: { in: ["PLATFORM_MEASURING", "OPEN", "OFFER_CHOSEN", "MEASURING", "CONTRACTING"] } },
    { deal: { status: { notIn: ["SPLIT_PAYOUT", "CANCELLED", "REFUNDED"] } } },
  ],
} satisfies Prisma.RequestWhereInput;

export async function hasOpenOrders(userId: string, client: Db = db): Promise<boolean> {
  return (await client.request.findFirst({ where: { clientId: userId, ...OPEN_ORDER }, select: { id: true } })) !== null;
}

/** Отказ в анкете мастера покупателю с незаконченными заказами. */
export async function assertNoOpenOrders(userId: string, client: Db = db): Promise<void> {
  if (await hasOpenOrders(userId, client)) fail.conflict(ru.oneRole.errors.openOrders);
}

/** Заказывал ли человек как покупатель: есть заявка, кроме черновика и удалённого черновика (отменён, не отправлялся). */
async function hasOrders(userId: string): Promise<boolean> {
  const order = await db.request.findFirst({
    where: { clientId: userId, status: { not: "DRAFT" }, NOT: { status: "CANCELLED", publishedAt: null } },
    select: { id: true },
  });
  return order !== null;
}

/**
 * Есть ли человеку зачем переходить в роль покупателя: мастеру в деле — только к прежним заказам, без анкеты и после отказа
 * он заказывает как все. Выдана ли роль, проверяет identity (`switchRole`).
 */
export async function mayActAsBuyer(user: Pick<CurrentUser, "id" | "executor">): Promise<boolean> {
  return !isWorkingMaster(user.executor) || hasOrders(user.id);
}
