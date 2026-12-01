import { company, type Company } from "@/config/company";
import type { MoneyTransactionStatus } from "@/generated/prisma/enums";
import { dealMoneyWords, type DealMoneyWords } from "@/i18n/ru/company-words";
import type { PdfSpec } from "../pdf/spec";
import { TEMPLATE_EDITION, dateTime, money } from "./common";
import { moneyTable } from "./contract";
import type { MoneyStatementData, StatementEntry } from "./types";

/*
 * Выписка по деньгам сделки (ТЗ п. 4.3, п. 7) — печатаемый таймлайн журнала операций. Строится только
 * из журнала (MoneyTransaction через deal-core.dealDocumentData), не из статуса сделки. Подписи не требует.
 * Выписку видят и покупатель, и мастер: в тексте только термины ТЗ п. 5 (запрещённые слова — ADR-009). Где лежат деньги —
 * по виду платёжного партнёра (`dealMoneyWords`): «в банке» или «на счёте платёжного партнёра».
 */

const operationLabel = (w: DealMoneyWords): Record<StatementEntry["type"], string> => ({
  HOLD: `Деньги покупателя зарезервированы ${w.where}`,
  FREEZE: "Выплата заморожена на время спора",
  UNFREEZE: "Выплата разморожена",
  SPLIT_MASTER: "Выплачено мастеру",
  SPLIT_PLATFORM: "Доход платформы (гарантия оплаты и клиента)",
  REFUND: "Возврат покупателю",
});

const statusLabel = (w: DealMoneyWords): Record<MoneyTransactionStatus, string> => ({
  PENDING: `ожидает подтверждения ${w.holderOf}`,
  SUCCEEDED: "проведено",
  FAILED: "отклонено",
});

function statusCell(e: StatementEntry, w: DealMoneyWords): string {
  const parts = [statusLabel(w)[e.status]];
  if (e.operationRef) parts.push(`№ ${e.operationRef}`);
  return parts.join(", ");
}

export function moneyStatementSpec(d: MoneyStatementData, c: Company = company): PdfSpec {
  const w = dealMoneyWords(c);
  const label = operationLabel(w);
  const basis = d.contractNumber ? `по договору № ${d.contractNumber}` : "по сделке";
  return {
    title: `Выписка по деньгам № ${d.number}`,
    issuedAt: d.issuedAt,
    footer: `Выписка № ${d.number}, версия ${d.version} · ${TEMPLATE_EDITION}`,
    blocks: [
      { kind: "title", text: `ВЫПИСКА ПО ДЕНЬГАМ СДЕЛКИ № ${d.number}` },
      { kind: "subtitle", text: `${basis} · «${d.dealTitle}» · сформирована ${dateTime(d.issuedAt)}` },
      { kind: "paragraph", text: `Выписка составлена по журналу операций с деньгами сделки. Деньги покупателя хранятся ${w.where}; платформа их не принимает и не хранит.` },
      { kind: "heading", text: "Суммы по оферте" },
      moneyTable(d.money),
      { kind: "heading", text: "Операции" },
      d.entries.length === 0
        ? { kind: "paragraph", text: "Операций с деньгами пока не было." }
        : {
            kind: "table",
            columns: [
              { header: "Дата", width: 0.22 },
              { header: "Операция", width: 0.36 },
              { header: "Сумма", width: 0.18, align: "right" },
              { header: "Статус", width: 0.24 },
            ],
            rows: d.entries.map((e) => [dateTime(e.at), label[e.type], money(e.amountTiyn), statusCell(e, w)]),
          },
      { kind: "paragraph", text: `Остаток денег сделки ${w.where} по проведённым операциям: ${money(d.bankBalanceTiyn)}.`, bold: true },
    ],
  };
}
