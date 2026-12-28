import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { ru } from "@/i18n/ru";
import { db, type Db } from "@/platform/db";
import { fail } from "@/platform/errors";
import { isEnabled } from "@/platform/features";
import { isWorkingMaster } from "./roles";
import type { CurrentUser } from "./session";

/**
 * Одна роль для новых заказов (ADR-023): мастер не заказывает (`cannotOrder`, запрет — requests, `requireOrderer`), а
 * покупатель с незаконченными заказами не подаёт анкету мастера. Выданные роли никто не снимает: прежние заказы и сделки
 * человек доводит до конца в той роли, в которой начал. Правило ждёт решения владельца и закрыто флагом `oneRole`: выключен —
 * роли работают по ADR-004, и мастер заказывает как все.
 */

/** Закрыты ли человеку новые заказы: мастер в деле при включённом правиле. */
export function cannotOrder(profile: Parameters<typeof isWorkingMaster>[0]): boolean {
  return isEnabled("oneRole") && isWorkingMaster(profile);
}

/** Незаконченный заказ: заявка отправлена и не закрыта, либо её сделка не дошла до конечного статуса. Черновик — не заказ. */
const OPEN_ORDER = {
  OR: [
    { status: { in: ["PLATFORM_MEASURING", "OPEN", "OFFER_CHOSEN", "MEASURING", "CONTRACTING"] } },
    { deal: { status: { notIn: ["SPLIT_PAYOUT", "CANCELLED", "REFUNDED"] } } },
  ],
} satisfies Prisma.RequestWhereInput;

/** Есть ли заказы, из-за которых анкету мастера подать нельзя; правило выключено — не мешают никакие. */
export async function hasOpenOrders(userId: string, client: Db = db): Promise<boolean> {
  if (!isEnabled("oneRole")) return false;
  return (await client.request.findFirst({ where: { clientId: userId, ...OPEN_ORDER }, select: { id: true } })) !== null;
}

/** Отказ в анкете мастера покупателю с незаконченными заказами. */
export async function assertNoOpenOrders(userId: string, client: Db = db): Promise<void> {
  if (await hasOpenOrders(userId, client)) fail.conflict(ru.oneRole.errors.openOrders);
}

/**
 * Есть ли у человека что-то своё в роли покупателя: заявка или черновик, кроме удалённого (отменён, не отправлялся). Черновик
 * считается: отправить его мастер уже не может, но удалить должен — а это делают в роли покупателя.
 */
async function hasOrders(userId: string): Promise<boolean> {
  const order = await db.request.findFirst({
    where: { clientId: userId, NOT: { status: "CANCELLED", publishedAt: null } },
    select: { id: true },
  });
  return order !== null;
}

/**
 * Есть ли человеку зачем переходить в роль покупателя: мастеру в деле — только к прежним заказам и черновикам, без анкеты и после отказа
 * он заказывает как все. Выдана ли роль, проверяет identity (`switchRole`).
 */
export async function mayActAsBuyer(user: Pick<CurrentUser, "id" | "executor">): Promise<boolean> {
  return !cannotOrder(user.executor) || hasOrders(user.id);
}
