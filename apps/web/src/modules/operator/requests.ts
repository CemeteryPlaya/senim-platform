import { operatorNameOf, type CurrentUser } from "@/modules/identity";
import { db } from "@/platform/db";
import { fail } from "@/platform/errors";
import { assertOperator } from "./access";

const HOUR = 3_600_000;

/**
 * Открытые заявки, которые ждут дольше `hours` часов и не имеют активного отклика
 * (SENT или ACCEPTED). Отклонённые отклики считаются: заявка после «замер без сделки» снова ждёт.
 */
export async function listStaleRequests(user: CurrentUser, input: { hours: number }, now = new Date()) {
  assertOperator(user);
  const rows = await db.request.findMany({
    where: {
      status: "OPEN",
      publishedAt: { lte: new Date(now.getTime() - input.hours * HOUR) },
      offers: { none: { status: { in: ["SENT", "ACCEPTED"] } } },
    },
    orderBy: { publishedAt: "asc" },
    select: {
      id: true,
      number: true,
      mode: true,
      segment: true,
      customType: true,
      publishedAt: true,
      furnitureType: { select: { name: true } },
      client: { select: { fullName: true, displayName: true, phone: true } },
      _count: { select: { offers: { where: { status: "DECLINED" } } } },
    },
  });
  return rows.map(({ _count, publishedAt, ...r }) => ({
    ...r,
    publishedAt: publishedAt!,
    declinedOffers: _count.offers,
    waitingHours: Math.floor((now.getTime() - publishedAt!.getTime()) / HOUR),
  }));
}

/**
 * Карточка заявки для оператора: о чём заявка и чья она (телефон — позвонить покупателю). Адреса здесь нет — он только в
 * сделке; от ИИН — последние 4 цифры (полностью — по нажатию, checkIdentity).
 */
export async function getOperatorRequest(user: CurrentUser, number: number) {
  assertOperator(user);
  const request = await db.request.findUnique({
    where: { number },
    select: {
      number: true,
      status: true,
      segment: true,
      city: true,
      customType: true,
      createdAt: true,
      publishedAt: true,
      furnitureType: { select: { name: true } },
      client: { select: { id: true, fullName: true, displayName: true, phone: true, iinLast4: true } },
    },
  });
  if (!request) return fail.notFound();
  const { client, furnitureType, customType, createdAt, publishedAt, ...rest } = request;
  return { ...rest, typeName: furnitureType?.name ?? customType, published: publishedAt !== null, at: publishedAt ?? createdAt, clientId: client.id, clientName: operatorNameOf(client), clientPhone: client.phone, clientIinLast4: client.iinLast4 };
}
