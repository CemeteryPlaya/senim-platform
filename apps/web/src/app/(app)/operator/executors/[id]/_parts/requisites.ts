import type { LegalForm } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";

const q = ru.app.operatorQueues;
const r = q.executors.card.requisites;

export type RequisitesInput = {
  legalForm: LegalForm;
  legalName: string;
  binIinLast4: string;
  signerFullName: string | null;
  payoutIbanLast4: string | null;
};

/** `last4` — ИИН/БИН: рядом с маской карточка ставит «Показать ИИН полностью» (IdentityReveal). */
export type RequisiteRow = { label: string; value: string; numeric?: true; last4?: string };

/**
 * Реквизиты исполнителя для сверки оператором (решение владельца 22.11.2026): название, форма, ИИН/БИН, подписант оферты
 * и счёт для оплаты. Номера — последние 4 символа (инвариант ПДн, ADR-014); ИИН/БИН полностью — по нажатию (ADR-021), счёт
 * — только в расписке.
 */
export function requisitesOf(x: RequisitesInput): RequisiteRow[] {
  return [
    { label: r.legalName, value: x.legalName },
    { label: r.legalForm, value: q.legalForms[x.legalForm] },
    { label: r.binIin, value: q.masked(x.binIinLast4), numeric: true, last4: x.binIinLast4 },
    { label: r.signer, value: x.signerFullName || q.none },
    x.payoutIbanLast4 ? { label: r.iban, value: q.masked(x.payoutIbanLast4), numeric: true } : { label: r.iban, value: r.ibanMissing },
  ];
}
