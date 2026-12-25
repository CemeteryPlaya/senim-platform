import "server-only";
import type { DealStatus, OfferStatus, SignParty } from "@/generated/prisma/enums";
import type { CurrentUser } from "@/modules/identity";
import { db } from "@/platform/db";
import { loadOwnRequest, requireClient } from "./access";
import { pathOf, TZ_PATH } from "./flows";
import { currentMasterPrice } from "./negotiation-state";

/**
 * Действующие цены и состояние предложений своих заявок глазами покупателя — лёгкое чтение рядом с `listOffers` (те же
 * права: только свои заявки, отозванные отклики не отдаются). Нужно экранам, которые показывают заявку одним состоянием
 * (главная, «Мои заявки», карточка заявки): сколько предложений действует, какая у каждого цена сейчас, есть ли сделка.
 *
 * - `live` — торг по предложению идёт (отклик отправлен, заявка открыта, путь ТЗ) — то же правило, что у `getNegotiation`;
 * - `priceTiyn` — цена, которую покупатель видит сейчас (`currentMasterPrice`): со сделкой — цена сделки, иначе — последняя
 *   цена мастера, не отозванная; раундов нет — цена отклика;
 * - `open` — предложение цены, которое ждёт ответа: чьё оно и сколько. Торг идёт (`live`), а открытой цены нет — её отозвали;
 * - `deal` — сделка по предложению: её статус (для «Завершена» у заявки) или `null`;
 * - `publicNumber` — номер мастера в адресах (`/executors/N`): по нему страница мастера узнаёт предложение этого мастера.
 *
 * Ничего не пишет. Чужая заявка — NOT_FOUND (как `listOffers`); без `requestId` — все свои заявки.
 */

export type OfferPriceState = {
  offerId: string;
  requestId: string;
  status: OfferStatus;
  live: boolean;
  priceTiyn: bigint;
  open: { party: SignParty; amountTiyn: bigint } | null;
  deal: { status: DealStatus } | null;
  publicNumber: number;
};

export async function myOfferStates(user: CurrentUser, input: { requestId?: string } = {}): Promise<OfferPriceState[]> {
  requireClient(user);
  if (input.requestId) await loadOwnRequest(db, user, input.requestId);
  const offers = await db.offer.findMany({
    where: { status: { not: "WITHDRAWN" }, request: { clientId: user.id }, ...(input.requestId ? { requestId: input.requestId } : {}) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      requestId: true,
      status: true,
      priceTiyn: true,
      request: { select: { status: true, preContractFlow: true } },
      deal: { select: { status: true, priceTiyn: true } },
      executor: { select: { publicNumber: true } },
      // Все раунды одним чтением: нужны и последняя цена мастера, и открытая; их единицы на отклик.
      proposals: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { party: true, status: true, amountTiyn: true } },
    },
  });
  return offers.map((o) => {
    const open = o.proposals.find((p) => p.status === "PROPOSED");
    return {
      offerId: o.id,
      requestId: o.requestId,
      status: o.status,
      live: o.status === "SENT" && o.request.status === "OPEN" && pathOf(o.request) === TZ_PATH,
      priceTiyn: currentMasterPrice(o),
      open: open ? { party: open.party, amountTiyn: open.amountTiyn } : null,
      deal: o.deal && { status: o.deal.status },
      publicNumber: o.executor.publicNumber,
    };
  });
}
