import "server-only";
import type { PriceProposal } from "@/generated/prisma/client";
import type { SignParty } from "@/generated/prisma/enums";
import { createDeal } from "@/modules/deal-core";
import {
  actorOf,
  CLIENT_IDENTITY_MISSING,
  IDENTITY_REQUIRED,
  recordPersonIdentity,
  requirePersonIdentity,
  type CurrentUser,
  type PersonIdentity,
} from "@/modules/identity";
import { notify } from "@/modules/notifications";
import { kztToTiyn, partyEstimate } from "@/modules/payments";
import { ru } from "@/i18n/ru";
import { db, isUniqueViolation, transaction, type Db, type Tx } from "@/platform/db";
import { expectOneUpdated, fail } from "@/platform/errors";
import { formatTiyn } from "@/features/format/format";
import { auditByUser, declineOtherOffers, links, loadExecutor, requestTitle } from "./access";
import { pathOf, TZ_PATH } from "./flows";
import { negotiationState } from "./negotiation-state";
import type { AcceptPriceInput, ProposePriceInput } from "./schema";
import { OFFER_TRANSITIONS, PROPOSAL_TRANSITIONS, REQUEST_TRANSITIONS, stored, transition, type ProposalWho } from "./transitions";

/**
 * Торг по отклику (решение 2.2.3, ТЗ п. 9): до оферты покупатель заявки и мастер отклика обмениваются ценами раундами.
 * Первое предложение — цена отклика (sendOffer). Встречная цена заменяет открытое предложение другой стороны (SUPERSEDED),
 * своё можно отозвать, чужое — принять: принятая цена — X сделки, сделка с офертой создаётся в той же транзакции,
 * заявка закрывается для остальных откликов. Только на пути ТЗ (не в сценариях до договора).
 * Права: только покупатель заявки и мастер этого отклика; остальным — «не найдено» (IDOR).
 */

const e = ru.requests.errors;
const n = ru.requests.notify;

const withRequest = {
  request: { include: { furnitureType: { select: { name: true } } } },
  executor: { select: { userId: true } },
} as const;

async function loadOffer(tx: Db, offerId: string) {
  return tx.offer.findUnique({ where: { id: offerId }, include: withRequest });
}
type LoadedOffer = NonNullable<Awaited<ReturnType<typeof loadOffer>>>;

/** Сторона пользователя в отклике. Чужой отклик — NOT_FOUND. Мастер — только подтверждённый оператором (статус из БД). */
async function partyOf(tx: Db, user: CurrentUser, offer: LoadedOffer | null): Promise<{ offer: LoadedOffer; party: SignParty }> {
  if (offer && user.role === "CLIENT" && offer.request.clientId === user.id) return { offer, party: "CLIENT" };
  if (offer && user.role === "EXECUTOR" && user.executor?.id === offer.executorId) {
    await loadExecutor(tx, user);
    return { offer, party: "EXECUTOR" };
  }
  return fail.notFound(e.offerNotFound);
}

/** Торг идёт, пока отклик отправлен, заявка открыта и идёт путём ТЗ. */
function isLive(offer: LoadedOffer): boolean {
  return offer.status === "SENT" && offer.request.status === "OPEN" && pathOf(offer.request) === TZ_PATH;
}

function requireLive(offer: LoadedOffer): void {
  if (!isLive(offer)) fail.conflict(e.negotiationClosed);
}

const roleTo = (proposal: Pick<PriceProposal, "party">, party: SignParty): ProposalWho => (proposal.party === party ? "AUTHOR" : "OTHER");

/** Вторая сторона отклика: кому уведомление и куда ссылка. */
function otherSide(offer: LoadedOffer, party: SignParty) {
  return party === "CLIENT"
    ? { userId: offer.executor.userId, link: links.executor(offer.requestId) }
    : { userId: offer.request.clientId, link: links.offer(offer.requestId, offer.id) };
}

/** Первое предложение торга — цена отклика от мастера (в транзакции отправки отклика). */
export async function openNegotiation(tx: Tx, offer: { id: string; priceTiyn: bigint }, executorUserId: string): Promise<void> {
  await tx.priceProposal.create({ data: { offerId: offer.id, authorId: executorUserId, party: "EXECUTOR", amountTiyn: offer.priceTiyn } });
}

/**
 * (б) спеки 2026-12-13, п. 7.2 — ДО транзакции действия: пришли ФИО и ИИН — сначала проверка чтением, что шаг пройдёт
 * (`step`: прежние отказы шага — раньше любых слов об ИИН; запись в identity необратима и не откатывается вместе с
 * транзакцией), затем запись — только от покупателя: поля от мастера — отказ без записи. ФИО и ИИН уже есть — запись
 * ничего не делает. Повтор безопасен: тот же ИИН — тот же ответ identity.
 */
async function recordBuyerIdentity(user: CurrentUser, identity: PersonIdentity | undefined, step: () => Promise<SignParty>): Promise<void> {
  if (!identity) return;
  if ((await step()) !== "CLIENT") fail.validation(ru.common.errors.invalid);
  await recordPersonIdentity(user, identity);
}

/**
 * Шаг «своя цена или встречная» — и проверка чтением (`db`), и транзакция (`tx`): сторона отклика, торг идёт, своё
 * открытое предложение не перебить (FORBIDDEN `waitAnswer`), та же цена — не встречная (VALIDATION `sameAmount`).
 * Покупателю цена выше открытой цены мастера — отказ (`aboveMasterPrice`): это лишний ноль, а мастер мог бы сразу принять
 * её и создать сделку. Мастер на цену покупателя вправе ответить ценой выше. Отказы экран различает по `details.reason`.
 */
async function proposeStep(tx: Db, user: CurrentUser, input: { offerId: string; amountKzt: number }) {
  const amountTiyn = kztToTiyn(input.amountKzt);
  const { offer, party } = await partyOf(tx, user, await loadOffer(tx, input.offerId));
  requireLive(offer);
  const open = await tx.priceProposal.findFirst({ where: { offerId: offer.id, status: "PROPOSED" } });
  if (!open) {
    transition(PROPOSAL_TRANSITIONS, "propose", "NONE", "AUTHOR");
    return { offer, party, amountTiyn, counter: null };
  }
  const to = stored(transition(PROPOSAL_TRANSITIONS, "counter", open.status, roleTo(open, party), undefined, e.waitAnswer));
  if (open.amountTiyn === amountTiyn) fail.validation(e.sameAmount, { reason: "sameAmount" });
  // Открытое предложение здесь всегда чужое (своё отсёк переход выше): у покупателя это цена мастера.
  if (party === "CLIENT" && amountTiyn > open.amountTiyn) {
    fail.validation(e.aboveMasterPrice(formatTiyn(open.amountTiyn)), { reason: "aboveMasterPrice", priceTiyn: String(open.amountTiyn) });
  }
  return { offer, party, amountTiyn, counter: { open, to } };
}

/**
 * Своя цена или встречная. Открытое предложение другой стороны становится SUPERSEDED, новое — PROPOSED.
 * Своё открытое предложение сначала отзывают. Две встречные одновременно — одна PROPOSED, вторая — CONFLICT.
 * Цену покупателя мастер может принять без участия покупателя — и сделка с офертой создастся: поэтому покупатель без ФИО
 * и ИИН предлагает цену только вместе с ними (`identity`), иначе IDENTITY_REQUIRED у полей формы.
 */
export async function proposePrice(user: CurrentUser, input: ProposePriceInput): Promise<{ proposalId: string }> {
  await recordBuyerIdentity(user, input.identity, async () => (await proposeStep(db, user, input)).party);
  try {
    return await transaction(async (tx) => {
      const { offer, party, amountTiyn, counter } = await proposeStep(tx, user, input);
      if (party === "CLIENT") await requirePersonIdentity(tx, user.id, IDENTITY_REQUIRED);
      const open = counter?.open ?? null;
      if (counter) {
        expectOneUpdated(
          await tx.priceProposal.updateMany({
            where: { id: counter.open.id, status: counter.open.status },
            data: { status: counter.to, decidedAt: new Date(), decidedById: user.id },
          }),
        );
      }
      // Второе открытое предложение по отклику упирается в частичный уникальный индекс → CONFLICT ниже.
      const created = await tx.priceProposal.create({ data: { offerId: offer.id, authorId: user.id, party, amountTiyn } });
      await auditByUser(tx, user, offer.requestId, {
        action: open ? "price.countered" : "price.proposed",
        entity: { type: "priceProposal", id: created.id },
        before: open ? { proposalId: open.id, amountTiyn: String(open.amountTiyn), status: open.status } : undefined,
        after: { status: created.status, party, amountTiyn: String(amountTiyn) },
        meta: { offerId: offer.id },
      });
      await notify(tx, {
        ...otherSide(offer, party),
        kind: "price.proposed",
        title: n.priceProposed.title,
        body: n.priceProposed.body(n.requestRef(requestTitle(offer.request), offer.request.number), formatTiyn(amountTiyn)),
      });
      return { proposalId: created.id };
    });
  } catch (err) {
    if (isUniqueViolation(err)) return fail.conflict();
    throw err;
  }
}

async function loadProposal(tx: Db, user: CurrentUser, proposalId: string) {
  const proposal = await tx.priceProposal.findUnique({ where: { id: proposalId } });
  if (!proposal) return fail.notFound(e.proposalNotFound);
  const { offer, party } = await partyOf(tx, user, await loadOffer(tx, proposal.offerId));
  return { proposal, offer, party };
}

/** Автор отзывает своё открытое предложение: PROPOSED → WITHDRAWN. Чужое отозвать нельзя. */
export async function withdrawPrice(user: CurrentUser, input: { proposalId: string }): Promise<void> {
  await transaction(async (tx) => {
    const { proposal, offer, party } = await loadProposal(tx, user, input.proposalId);
    requireLive(offer);
    const to = stored(transition(PROPOSAL_TRANSITIONS, "withdraw", proposal.status, roleTo(proposal, party), undefined, e.notYourProposal));
    expectOneUpdated(
      await tx.priceProposal.updateMany({ where: { id: proposal.id, status: proposal.status }, data: { status: to, decidedAt: new Date(), decidedById: user.id } }),
    );
    await auditByUser(tx, user, offer.requestId, {
      action: "price.withdrawn",
      entity: { type: "priceProposal", id: proposal.id },
      before: { status: proposal.status },
      after: { status: to },
      meta: { offerId: offer.id },
    });
    await notify(tx, {
      ...otherSide(offer, party),
      kind: "price.withdrawn",
      title: n.priceWithdrawn.title,
      body: n.priceWithdrawn.body(n.requestRef(requestTitle(offer.request), offer.request.number), formatTiyn(proposal.amountTiyn)),
    });
  });
}

/**
 * Шаг «принять цену» — и проверка чтением (`db`), и транзакция (`tx`): сторона отклика, торг идёт, принять можно только
 * чужое открытое предложение (FORBIDDEN `ownProposal`), переходы предложения, заявки и отклика — по таблицам.
 */
async function acceptStep(tx: Db, user: CurrentUser, input: { proposalId: string }) {
  const { proposal, offer, party } = await loadProposal(tx, user, input.proposalId);
  requireLive(offer);
  const r = offer.request;
  const to = stored(transition(PROPOSAL_TRANSITIONS, "accept", proposal.status, roleTo(proposal, party), undefined, e.ownProposal));
  const requestTo = transition(REQUEST_TRANSITIONS, "priceAccepted", r.status, party, pathOf(r));
  const offerTo = transition(OFFER_TRANSITIONS, "priceAccepted", offer.status, party);
  return { proposal, offer, party, r, to, requestTo, offerTo };
}

/**
 * Принять цену другой стороны: предложение ACCEPTED, отклик ACCEPTED, остальные отправленные отклики DECLINED,
 * заявка OPEN → CONTRACTING и сделка с офертой (deal-core.createDeal) — всё в одной транзакции.
 * Двойной клик и одновременный акцепт по двум откликам — одна сделка (условные обновления).
 * Сделка не создаётся, пока у покупателя нет ФИО и ИИН (сторона оферты, подпись ЭЦП): покупатель передаёт их здесь
 * (`identity`), без них — IDENTITY_REQUIRED у полей; мастер, принимающий цену такого покупателя, — CLIENT_IDENTITY_MISSING.
 */
export async function acceptPrice(user: CurrentUser, input: AcceptPriceInput): Promise<{ dealId: string }> {
  await recordBuyerIdentity(user, input.identity, async () => (await acceptStep(db, user, input)).party);
  return transaction(async (tx) => {
    const { proposal, offer, party, r, to, requestTo, offerTo } = await acceptStep(tx, user, input);
    await requirePersonIdentity(tx, r.clientId, party === "CLIENT" ? IDENTITY_REQUIRED : CLIENT_IDENTITY_MISSING);

    expectOneUpdated(
      await tx.priceProposal.updateMany({ where: { id: proposal.id, status: proposal.status }, data: { status: to, decidedAt: new Date(), decidedById: user.id } }),
    );
    expectOneUpdated(await tx.request.updateMany({ where: { id: r.id, status: r.status }, data: { status: requestTo } }));
    expectOneUpdated(await tx.offer.updateMany({ where: { id: offer.id, status: offer.status }, data: { status: offerTo } }));
    const declined = await declineOtherOffers(tx, r, offer.id, transition(OFFER_TRANSITIONS, "closedForOthers", "SENT", "SYSTEM"));

    // Оферта — от имени принявшего; deal-core уведомляет обе стороны «Оферта готова».
    const { dealId } = await createDeal(tx, { requestId: r.id, offerId: offer.id, priceTiyn: proposal.amountTiyn, title: requestTitle(r), actor: actorOf(user) });
    await auditByUser(tx, user, r.id, {
      action: "price.accepted",
      entity: { type: "priceProposal", id: proposal.id },
      before: { status: proposal.status, request: r.status, offer: offer.status },
      after: { status: to, request: requestTo, offer: offerTo, amountTiyn: String(proposal.amountTiyn), dealId },
      meta: { offerId: offer.id, declined },
    });
    return { dealId };
  });
}

// ─── чтение ──────────────────────────────────────────────────────────────────

/**
 * Торг глазами стороны отклика: раунды по порядку, открытое предложение, что можно сделать, и смета до оплаты
 * по текущей цене (покупателю — цена без доплат, мастеру — с гарантией 6 %, ТЗ п. 5, ADR-015).
 */
export async function getNegotiation(user: CurrentUser, input: { offerId: string }) {
  const { offer, party } = await partyOf(db, user, await loadOffer(db, input.offerId));
  const rows = await db.priceProposal.findMany({ where: { offerId: offer.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const live = isLive(offer);
  const state = negotiationState(rows, party, live, offer.priceTiyn);
  const deal = state.accepted ? await db.deal.findUnique({ where: { offerId: offer.id }, select: { id: true } }) : null;
  return {
    offerId: offer.id,
    party,
    live,
    rounds: rows.map((p) => ({ id: p.id, party: p.party, mine: p.party === party, amountTiyn: p.amountTiyn, status: p.status, createdAt: p.createdAt, decidedAt: p.decidedAt })),
    open: state.open,
    can: state.can,
    priceTiyn: state.priceTiyn,
    estimate: partyEstimate(party, state.priceTiyn),
    dealId: deal?.id ?? null,
  };
}
export type NegotiationView = Awaited<ReturnType<typeof getNegotiation>>;
