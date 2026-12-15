import type { MoneyTransactionType } from "@/generated/prisma/enums";
import { db } from "@/platform/db";

/**
 * Проведённые операции журнала денег стороны сделки — источник событий «Готово» (спека 2026-12-15, R11): «Деньги в банке»
 * (HOLD), возврат (REFUND), «Первая оплата за работу» (SPLIT_MASTER). Только итог SUCCEEDED со временем итога: статус сделки
 * и ждущие операции не в счёт (журнал — единственный источник правды о деньгах). Окно — по времени итога, а не по списку
 * сделок экрана (у него свой предел).
 */

export type MoneyParty = { clientId: string } | { executorId: string };

export const MONEY_EVENT_TYPES = ["HOLD", "REFUND", "SPLIT_MASTER"] as const satisfies readonly MoneyTransactionType[];
export type MoneyEventType = (typeof MONEY_EVENT_TYPES)[number];

export type SettledMoneyEvent = { dealId: string; type: MoneyEventType; settledAt: Date };

export type SettledMoneyEventsOptions = {
  /** Только итоги строго позже этого времени (первая отметка человека); null — все. */
  since: Date | null;
  dealId?: string;
  types: readonly MoneyEventType[];
  limit?: number;
};

const isEventType = (type: MoneyTransactionType): type is MoneyEventType => (MONEY_EVENT_TYPES as readonly MoneyTransactionType[]).includes(type);

/** События по сделкам стороны (`clientId` — покупатель, `executorId` — профиль мастера) по возрастанию времени итога. */
export async function settledMoneyEvents(party: MoneyParty, opts: SettledMoneyEventsOptions): Promise<SettledMoneyEvent[]> {
  if (opts.types.length === 0) return [];
  const rows = await db.moneyTransaction.findMany({
    where: {
      status: "SUCCEEDED",
      type: { in: [...opts.types] },
      settledAt: opts.since ? { gt: opts.since } : { not: null },
      ...(opts.dealId !== undefined && { dealId: opts.dealId }),
      deal: "clientId" in party ? { clientId: party.clientId } : { executorId: party.executorId },
    },
    orderBy: [{ settledAt: "asc" }, { seq: "asc" }],
    take: opts.limit,
    select: { dealId: true, type: true, settledAt: true },
  });
  return rows.flatMap((row) => (row.settledAt && isEventType(row.type) ? [{ dealId: row.dealId, type: row.type, settledAt: row.settledAt }] : []));
}
