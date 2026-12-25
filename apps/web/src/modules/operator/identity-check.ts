import { randomUUID } from "node:crypto";
import type { LegalForm } from "@/generated/prisma/enums";
import { recordAudit } from "@/modules/audit";
import { actorOf, revealForOperator, type CurrentUser } from "@/modules/identity";
import { db } from "@/platform/db";
import { fail } from "@/platform/errors";
import { assertOperator } from "./access";
import type { IdentityCheckInput } from "./schemas";

/** ФИО, ИИН и реквизиты человека полностью — для сверки с документами. `null` — не указано. */
export type IdentityCheck = {
  fullName: string | null;
  iin: string | null;
  /** Реквизиты мастера; у покупателя — `null`. */
  party: { legalForm: LegalForm; legalName: string | null; binIin: string | null; signerFullName: string | null; signerIin: string | null } | null;
};

/**
 * Оператор смотрит полный ИИН человека (ADR-021, решение владельца 25.12.2026): сверить с удостоверением, пока мастер не
 * допущен, и разобрать обращение. Роль и второй фактор проверяет ещё и identity; каждый просмотр — в журнале web
 * (`pii.identity_viewed`, у мастера — в истории его карточки) и в журнале identity (`pii.revealed`), без самих данных.
 * Запись в журнал — до ответа: не записалось — данных нет.
 */
export async function checkIdentity(operator: CurrentUser, { userId }: IdentityCheckInput): Promise<IdentityCheck> {
  assertOperator(operator);
  const checkId = randomUUID();
  const details = await revealForOperator(operator, userId, checkId);
  if (!details) return fail.notFound();
  const profile = await db.executorProfile.findUnique({ where: { userId }, select: { id: true } });
  await recordAudit(db, {
    actor: actorOf(operator),
    action: "pii.identity_viewed",
    entity: { type: "user", id: userId },
    scope: profile ? `executor:${profile.id}` : `user:${userId}`,
    meta: { checkId },
  });
  const { fullName, iin, legalForm, legalName, binIin, signerFullName, signerIin } = details;
  return { fullName, iin, party: legalForm && { legalForm, legalName, binIin, signerFullName, signerIin } };
}
