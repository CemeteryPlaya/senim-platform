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
