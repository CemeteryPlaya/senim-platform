import type { DealStatus, DisputeOutcome, DisputeStatus } from "@/generated/prisma/enums";
import { computeSplit, type Split } from "@/modules/payments";

/**
 * Итог решённого спора для оператора — чистые функции. По разделу и полному возврату деньги уходят из банка не по оферте, а
 * статус сделки меняется только после подтверждения банка: до него сделка числилась бы «Сдана, ждёт акта».
 */

type DisputeFacts = { status: DisputeStatus; outcome: DisputeOutcome | null };

const FINAL: readonly DealStatus[] = ["SPLIT_PAYOUT", "REFUNDED", "CANCELLED"];

/** Решение, по которому деньги уходят из банка; «Продолжить работу» их не двигает. */
const movesMoney = (d: DisputeFacts) => d.status === "RESOLVED" && d.outcome !== null && d.outcome !== "CONTINUE";

/** Спор решён разделом или возвратом, а сделка ещё не завершена: осталось подтверждение банка. */
export const awaitsBankAfterDispute = (status: DealStatus, disputes: readonly DisputeFacts[]): boolean => !FINAL.includes(status) && disputes.some(movesMoney);

/** Кому сколько по решению спора (та же формула, что у самого решения); спор деньги не менял — `null`: действуют суммы оферты. */
export function settlementOf(priceTiyn: bigint, disputes: readonly (DisputeFacts & { masterShareTiyn: bigint | null })[]): Split | null {
  const decided = disputes.find(movesMoney);
  if (!decided) return null;
  return computeSplit(priceTiyn, decided.outcome === "PARTIAL_SPLIT" ? (decided.masterShareTiyn ?? 0n) : 0n);
}
