import { db } from "@/platform/db";

/**
 * Принятые сделки стороны — источник «Работа принята» для «Готово» (спека 2026-12-15, R11). Время — `Deal.acceptedAt`:
 * такой операции в журнале денег нет. Окно — по времени приёмки, а не по списку сделок экрана (у него свой предел).
 * Сторона — `clientId` покупателя или `executorId` профиля мастера.
 */
export async function acceptedDeals(
  party: { clientId: string } | { executorId: string },
  opts: { since: Date; dealId?: string },
): Promise<{ id: string; acceptedAt: Date }[]> {
  const rows = await db.deal.findMany({
    where: {
      ...("clientId" in party ? { clientId: party.clientId } : { executorId: party.executorId }),
      ...(opts.dealId !== undefined && { id: opts.dealId }),
      acceptedAt: { gt: opts.since },
    },
    orderBy: [{ acceptedAt: "asc" }, { number: "asc" }],
    select: { id: true, acceptedAt: true },
  });
  return rows.flatMap((row) => (row.acceptedAt ? [{ id: row.id, acceptedAt: row.acceptedAt }] : []));
}

/** Сделки из списка, о которых уже нельзя сказать «Мастер начнёт работу»: он начал или открыт спор («Готово» об оплате). */
export async function dealsPastStart(ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db.deal.findMany({
    where: { id: { in: [...ids] }, OR: [{ startedAt: { not: null } }, { disputes: { some: { status: "OPEN" } } }] },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}
