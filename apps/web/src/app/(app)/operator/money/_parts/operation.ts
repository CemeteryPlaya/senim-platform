import { formatTiyn } from "@/features/format/format";
import { operatorQueues } from "@/i18n/ru/app/operator-queues";
import type { ManualOperationType } from "@/modules/operator";

const t = operatorQueues.money;

/** Операция глазами формы решения: имена и строка счёта готовы для показа (последние 4 знака). */
export type Operation = {
  id: string;
  type: ManualOperationType;
  amountTiyn: bigint;
  dealNumber: number;
  clientName: string;
  executorName: string;
  account: string;
};

/** «Выплата мастеру, 94 000 ₸, сделка №5». */
export const operationLine = (op: Pick<Operation, "type" | "amountTiyn" | "dealNumber">): string => t.operation(t.types[op.type], formatTiyn(op.amountTiyn), op.dealNumber);

/**
 * Окно перед подтверждением — у денег, которые уходят человеку (выплата мастеру, возврат): кому, сколько и что отменить нельзя.
 * У остальных операций окна нет — `null`.
 */
export function confirmWindow(op: Operation): { title: string; body: string } | null {
  const w = t.confirmWindow;
  if (op.type === "SPLIT_MASTER") return { title: w.title.SPLIT_MASTER, body: w.master(operationLine(op), op.executorName, op.account) };
  if (op.type === "REFUND") return { title: w.title.REFUND, body: w.client(operationLine(op), op.clientName) };
  return null;
}

/** Пояснение окна «Отказ банка»: какая операция и кто узнает об отказе; у оплаты — ещё и как снять запрос передумавшего. */
export function failDescription(op: Operation): string {
  const { common, platform, hold } = t.failLead;
  return [`${operationLine(op)}.`, op.type === "SPLIT_PLATFORM" ? platform : common, ...(op.type === "HOLD" ? [hold] : [])].join(" ");
}
