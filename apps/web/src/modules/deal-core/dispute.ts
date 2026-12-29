import type { DisputeOutcome } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { recordAudit } from "@/modules/audit";
import { actorOf, type CurrentUser } from "@/modules/identity";
import { notifyOperators } from "@/modules/notifications";
import { isUniqueViolation, transaction, type Tx } from "@/platform/db";
import { expectOneUpdated, fail } from "@/platform/errors";
import { parseInput } from "@/platform/validation";
import type { ResolveDispute } from "./contracts";
import { disputeLink, notifyBoth, notifyParty, orderOf, otherParty, partyText } from "./effects";
import { freezePayout, processDealMoney, requestPayout, requestRefund, unfreezePayout } from "./money";
import { attachOwnFiles } from "./ports";
import { disputePositionSchema, MAX_PHOTOS, openDisputeSchema, resolveDisputeSchema } from "./schemas";
import { contextOf, lockDeal, refuse, requireRole, scopeOf, type DealState } from "./state";
import { DISPUTABLE } from "./transitions";

/**
 * Спор (ТЗ п. 9, ADR-009 раздел 3). Открывает любая сторона с PAID_HOLD по READY; один открытый на сделку
 * (частичный уникальный индекс). Пока открыт — все переходы сделки и выплата запрещены (таблица переходов),
 * в журнале — FREEZE. Решает оператор; итог оформляется операциями журнала, статус двигают их подтверждения.
 */

const t = ru.deal.notify;
const e = ru.deal.errors;

export async function openDispute(
  user: CurrentUser,
  raw: { dealId: string; reason: string; description: string; photoIds?: string[] },
): Promise<{ disputeId: string }> {
  const input = parseInput(openDisputeSchema, raw);
  try {
    return await transaction(async (tx) => {
      const deal = await lockDeal(tx, input.dealId);
      const who = requireRole(user, deal);
      if (who === "OPERATOR") return fail.forbidden(e.notYourAction);
      const ctx = contextOf(deal);
      if (ctx.openDispute) return fail.conflict(e.disputeExists);
      if (!DISPUTABLE.includes(deal.status)) return fail.conflict(e.disputeNotNow);
      if (ctx.money.exitRequested) return refuse("moneyLeaving");
      const dispute = await tx.dispute.create({
        data: {
          dealId: deal.id,
          openedInStatus: deal.status,
          openedById: user.id,
          reason: input.reason,
          description: await partyText(tx, deal, who, input.description),
        },
        select: { id: true },
      });
      await attachOwnFiles(tx, { fileIds: input.photoIds, uploadedById: user.id, owner: { disputeId: dispute.id } });
      await recordAudit(tx, {
        actor: actorOf(user),
        action: "dispute.opened",
        entity: { type: "dispute", id: dispute.id },
        scope: scopeOf(deal.id),
        after: { reason: input.reason, openedInStatus: deal.status },
      });
      await freezePayout(tx, deal, dispute.id, user.id);
      await notifyParty(tx, deal, otherParty(who), "dispute.opened", { title: t.disputeOpened.title, body: t.disputeOpened.body(orderOf(deal), t.side[who]) });
      const { title, body } = t.operators.disputeOpened;
      await notifyOperators(tx, { kind: "dispute.opened", title, body: body(orderOf(deal)), link: `/operator/disputes/${dispute.id}` });
      return { disputeId: dispute.id };
    });
  } catch (err) {
    // Параллельное открытие второго спора: частичный уникальный индекс «один открытый на сделку».
    if (isUniqueViolation(err)) return fail.conflict(e.disputeExists);
    throw err;
  }
}

async function lockDispute(tx: Tx, disputeId: string) {
  const ref = await tx.dispute.findUnique({ where: { id: disputeId }, select: { dealId: true } });
  if (!ref) return fail.notFound(e.disputeNotFound);
  const deal = await lockDeal(tx, ref.dealId);
  const dispute = await tx.dispute.findUniqueOrThrow({ where: { id: disputeId } });
  return { deal, dispute };
}

/**
 * Фото запроса, которые ещё не приложены к этому спору. Свои уже приложенные пропускаем: повтор запроса (двойное нажатие,
 * потерянный ответ) не ошибка и не даёт дублей. Чужие и занятые другим файлы остаются в списке — на них откажет files. Вместе с уже
 * приложенными у стороны не больше MAX_PHOTOS на спор: сделка заблокирована вызывающим, поэтому параллельные запросы предел
 * не обойдут.
 */
async function newPhotos(tx: Tx, disputeId: string, userId: string, photoIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(photoIds)];
  if (ids.length === 0) return [];
  const attached = await tx.storedFile.findMany({ where: { disputeId, uploadedById: userId }, select: { id: true } });
  const known = new Set(attached.map((file) => file.id));
  const fresh = ids.filter((id) => !known.has(id));
  const tooMany = ru.deal.validation.tooManyPhotos(MAX_PHOTOS);
  if (fresh.length > 0 && known.size + fresh.length > MAX_PHOTOS) fail.validation(tooMany, { fieldErrors: { photoIds: [tooMany] } });
  return fresh;
}

/**
 * Позиция стороны по открытому спору: текст (без контактов и имени мастера) и фото — в одной транзакции. Повтор того же
 * запроса ничего не меняет; в решённый спор не добавить ни текст, ни фото.
 */
export async function submitDisputePosition(user: CurrentUser, raw: { disputeId: string; position: string; photoIds?: string[] }): Promise<void> {
  const input = parseInput(disputePositionSchema, raw);
  await transaction(async (tx) => {
    const { deal, dispute } = await lockDispute(tx, input.disputeId);
    const who = requireRole(user, deal);
    if (who === "OPERATOR") return fail.forbidden(e.positionNotParty);
    if (dispute.status !== "OPEN") return fail.conflict(e.disputeResolved);
    const text = await partyText(tx, deal, who, input.position);
    const photoIds = await newPhotos(tx, dispute.id, user.id, input.photoIds);
    if (photoIds.length === 0 && text === (who === "CLIENT" ? dispute.clientPosition : dispute.executorPosition)) return;
    const result = await tx.dispute.updateMany({ where: { id: dispute.id, status: "OPEN" }, data: who === "CLIENT" ? { clientPosition: text } : { executorPosition: text } });
    expectOneUpdated(result, e.disputeResolved);
    await attachOwnFiles(tx, { fileIds: photoIds, uploadedById: user.id, owner: { disputeId: dispute.id } });
    await recordAudit(tx, { actor: actorOf(user), action: "dispute.position.submitted", entity: { type: "dispute", id: dispute.id }, scope: scopeOf(deal.id), after: { photos: photoIds.length } });
  });
}

/** Операции журнала по итогу спора; статус сделки двинут их подтверждения (onMoneySettled). */
async function applyOutcome(tx: Tx, deal: DealState, disputeId: string, outcome: DisputeOutcome, share: bigint | undefined, operatorId: string): Promise<void> {
  await unfreezePayout(tx, deal, disputeId, operatorId);
  if (outcome === "FULL_REFUND") {
    // Полный возврат: заявку отменит подтверждение возврата банком (onMoneySettled → REFUNDED), как при отмене.
    await requestRefund(tx, deal, deal.money.heldEntry?.amountTiyn ?? deal.buyerTotalTiyn, { disputeId, actorId: operatorId });
  }
  if (outcome === "PARTIAL_SPLIT") await requestPayout(tx, deal, { basisDocumentId: null, disputeId, shareTiyn: share });
}

/**
 * Решение оператора (таблица ADR-009 раздел 3): во всех итогах — UNFREEZE;
 * CONTINUE — и только; FULL_REFUND — REFUND всего оплаченного (защита тоже возвращается, доход 0);
 * PARTIAL_SPLIT — RELEASE, SPLIT_MASTER = ⌊Y×0,94⌋, SPLIT_PLATFORM = Y − ⌊Y×0,94⌋ (гарантия 6% с признанной части, ADR-015;
 * computeSplit), REFUND остатка.
 * Двойной клик — CONFLICT: спор закрывается условным обновлением «where status = OPEN».
 */
export const resolveDispute: ResolveDispute = async (operator, raw) => {
  if (operator.role !== "OPERATOR") return fail.forbidden();
  const input = parseInput(resolveDisputeSchema, raw);
  const dealId = await transaction(async (tx) => {
    const { deal, dispute } = await lockDispute(tx, input.disputeId);
    if (dispute.status !== "OPEN") return fail.conflict(e.disputeResolved);
    const share = input.masterShareTiyn;
    if (share !== undefined && (share <= 0n || share > deal.priceTiyn)) return fail.validation(e.shareRange, { fieldErrors: { masterShareTiyn: [e.shareRange] } });
    const result = await tx.dispute.updateMany({
      where: { id: dispute.id, status: "OPEN" },
      data: { status: "RESOLVED", outcome: input.outcome, masterShareTiyn: share ?? null, rationale: input.rationale, resolvedById: operator.id, resolvedAt: new Date() },
    });
    expectOneUpdated(result, e.disputeResolved);
    await recordAudit(tx, {
      actor: actorOf(operator),
      action: "dispute.resolved",
      entity: { type: "dispute", id: dispute.id },
      scope: scopeOf(deal.id),
      before: { status: "OPEN" },
      after: { status: "RESOLVED", outcome: input.outcome, masterShareTiyn: share?.toString() ?? null },
    });
    await applyOutcome(tx, deal, dispute.id, input.outcome, share, operator.id);
    await notifyBoth(tx, deal, "dispute.resolved", { title: t.disputeResolved.title, body: t.disputeResolved.body(orderOf(deal)) }, disputeLink(deal.id));
    return deal.id;
  });
  await processDealMoney(dealId);
};
