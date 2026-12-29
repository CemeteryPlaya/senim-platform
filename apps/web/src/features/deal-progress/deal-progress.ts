import type { DealStatus } from "@/generated/prisma/enums";

/** Номер текущего шага: 0..5 — шаг из шести, 6 — все пройдены. */
export type ProgressStep = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Что о сделке нужно шкале; `signed` — оферта заключена (`Deal.signedAt`), до этого оплаты ещё не ждут. */
export type ProgressDeal = { status: DealStatus; signed: boolean; hasOpenDispute: boolean };

export type DealProgressView =
  | { kind: "steps"; current: ProgressStep; muted: boolean }
  | { kind: "banner"; tone: "cancelled" | "refunded" };

const CURRENT: Record<Exclude<DealStatus, "CREATED" | "CANCELLED" | "REFUNDED">, ProgressStep> = {
  PAID_HOLD: 2,
  IN_PROGRESS: 2,
  READY: 4,
  ACCEPTED: 5,
  SPLIT_PAYOUT: 6,
};

/**
 * Статус сделки ТЗ п. 9 → вид шкалы (спека 8а). Только отображение, логика статусов не меняется: `CREATED` — это два шага,
 * подпись оферты и, когда её подписали обе стороны, оплата.
 * Открытый спор оставляет шаги видимыми, но серыми; у отменённой и возвращённой сделки шагов нет.
 */
export function dealProgressView({ status, signed, hasOpenDispute }: ProgressDeal): DealProgressView {
  if (status === "CANCELLED") return { kind: "banner", tone: "cancelled" };
  if (status === "REFUNDED") return { kind: "banner", tone: "refunded" };
  const unpaid = signed ? 1 : 0;
  return { kind: "steps", current: status === "CREATED" ? unpaid : CURRENT[status], muted: hasOpenDispute };
}
