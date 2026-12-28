import type { Metadata } from "next";
import { ru } from "@/i18n/ru";
import { dealContacts, getDealPortfolioPanel, type DealPortfolioPanel } from "@/modules/companies";
import { bankConsentState, getDealShowcase, isEndedSigned, type DealView } from "@/modules/deal-core";
import { needsPosition } from "@/modules/deal-core/client";
import { readDealDocuments, readDealSubject, type DealSubject } from "@/modules/documents";
import type { CurrentUser } from "@/modules/identity";
import { getDealAddress, getFlowProgress, getIncomingRequest, type FlowProgress } from "@/modules/requests";
import { todayAstana } from "@/platform/astana";
import { getDevice, type Device } from "@/platform/device";
import { isEnabled } from "@/platform/features";
import { logger } from "@/platform/logger";
import { GuideMount } from "../../../_guides/GuideMount";
import { pendingMilestones } from "../../../_guides/milestones";
import { guideProps } from "../../../_guides/screen";
import { pageHref, requireV2User } from "../../../_shell/auth";
import { to } from "../../../_shell/paths";
import { seenNotices } from "../../../_shell/seen-notices";
import type { DealSide } from "../../../_shell/side";
import { cardCover } from "../../../_parts/deal-cover";
import { designView } from "../../../_parts/design-files";
import { dealChip, dealStepsView, masterConsentMissing, masterPaid, neverPaid, payWaitsMaster, resolvedOutcome } from "../../../_parts/deal-summary";
import {
  cancelText,
  dealEnded,
  dealHrefs,
  deliveryView,
  documentRows,
  HISTORY_SHOWN,
  historyView,
  masterMoneyView,
  moneyView,
  nowView,
  orderRows,
  reportsView,
  buyerPortfolioStep,
  portfolioStep,
  reviewRows,
  showcaseLine,
} from "../_parts/deal-card";
import { DealCardView, type CardView } from "../_parts/DealCardView";
import { flowView } from "../_parts/flow-view";
import { partyDealOnce } from "./party-deal-once";

const t = ru.app.deal.card;
const tm = ru.app.masterDeal.card;

export const metadata: Metadata = { title: t.metaTitle };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

type Place = { address: string | null; location: { lat: number; lng: number } | null };
const NO_PLACE: Place = { address: null, location: null };

/**
 * Адрес сделки для покупателя (ADR-016) — его же адрес из модуля заявок (`getDealAddress`). Сбой чтения не роняет карточку:
 * строка «Адрес» покажет «Не указан» со ссылкой на экран адреса, где адрес прочитается заново.
 */
async function buyerAddress(user: CurrentUser, deal: DealView): Promise<Place> {
  try {
    return await getDealAddress(user, deal.id);
  } catch (error) {
    logger.warn("deal buyer address failed", { dealId: deal.id, error });
    return NO_PLACE;
  }
}

/**
 * Адрес заказа для мастера — только то, что отдаёт модуль заявок (`getIncomingRequest`: адрес — мастеру выбранного
 * предложения), и только после заключения оферты. Сбой чтения или неодобренный мастер (`notApproved`) не роняют карточку:
 * строка «Адрес» — как без адреса (уточнить в чате).
 */
async function masterAddress(user: CurrentUser, deal: DealView): Promise<Place> {
  if (deal.dates.signedAt === null) return NO_PLACE;
  try {
    const { address, location } = await getIncomingRequest(user, deal.requestId);
    return { address, location };
  } catch (error) {
    logger.warn("deal address failed", { dealId: deal.id, error });
    return NO_PLACE;
  }
}

/**
 * Этапы заявки сценария до оферты (как `DealFlowSteps` v1): только при флаге preContractFlows и пока оферта не исполняется
 * (`CREATED`). Путь ТЗ — `current: null`, блока нет. Сбой чтения не роняет карточку: блока нет.
 */
async function flowOf(user: CurrentUser, deal: DealView): Promise<FlowProgress | null> {
  if (!isEnabled("preContractFlows") || deal.status !== "CREATED") return null;
  try {
    return await getFlowProgress(user, { offerId: deal.offerId });
  } catch (error) {
    logger.warn("deal flow progress failed", { dealId: deal.id, error });
    return null;
  }
}

/**
 * «Фото в портфолио» (как `DealPortfolioPanel` v1): только при флаге dealPortfolio, только мастеру и только у завершённой
 * сделки (остальное модуль отвечает `null`). Сбой чтения не роняет карточку: блока нет.
 */
async function portfolioOf(user: CurrentUser, deal: DealView, side: DealSide): Promise<DealPortfolioPanel | null> {
  if (!isEnabled("dealPortfolio") || side !== "EXECUTOR" || deal.status !== "SPLIT_PAYOUT") return null;
  try {
    return await getDealPortfolioPanel(user, deal.id);
  } catch (error) {
    logger.warn("deal portfolio panel failed", { dealId: deal.id, error });
    return null;
  }
}

/**
 * Карточка сделки стороны в активной роли (главный экран доверия): что сейчас и одно главное действие шага, деньги из
 * журнала, ход сделки, ход работ (отчёты мастера — обеим сторонам), заказ, документы, другая сторона (контакты — после оферты), история; отмена и
 * спор — в меню «Действия». Действие шага ведёт на свой экран (подпись, оплата, отзыв — покупатель; подпись, начало
 * работы, сдача — мастер). Ворота — `partyDeal` (через `partyDealOnce`, общий с layout.tsx): сторона в другой своей роли — переключение роли, оператор — на свою карточку `/operator/deals/<id>`, чужая и
 * несуществующая — 404. Документы читаются без выпуска выписки (`readDealDocuments`): открытие карточки ничего не пишет.
 */
export default async function DealPage({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireV2User(pageHref(`/deals/${encodeURIComponent(id)}`, sp));
  // Сделку уже прочитали ворота (layout.tsx) — то же чтение из `cache`, второго запроса нет.
  const { deal, side } = await partyDealOnce(user, id);
  const device = await getDevice();
  const [seen, documents, subject, contacts, bank, place, showcase, flow, portfolio, guides] = await Promise.all([
    seenNotices(user.id, `/deals/${deal.id}`),
    readDealDocuments(user, deal.id),
    readDealSubject(user, deal.id),
    dealContacts(user, deal.id),
    // Отметки «Передача данных банку» есть только до оплаты. Сбой чтения не роняет карточку: кнопка оплаты остаётся
    // (модуль сам откажет, если отметки нет).
    deal.status === "CREATED"
      ? bankConsentState(user, deal.id).catch((error: unknown) => {
          logger.warn("bank consent state failed", { dealId: deal.id, error });
          return null;
        })
      : Promise.resolve(null),
    side === "EXECUTOR" ? masterAddress(user, deal) : buyerAddress(user, deal),
    // Выбор показа — только покупателю оконченной сделки с офертой; сбой чтения не роняет карточку.
    side === "CLIENT" && isEndedSigned({ status: deal.status, signedAt: deal.dates.signedAt })
      ? getDealShowcase(user, deal.id).catch((error: unknown) => {
          logger.warn("deal showcase failed", { dealId: deal.id, error });
          return null;
        })
      : Promise.resolve(null),
    flowOf(user, deal),
    portfolioOf(user, deal, side),
    // Подсказки (спека 2026-12-15, §4.2, §4.5): сценарий стороны (`buyer-deal` / `master-deal`) и «Готово» по этой сделке
    // («Деньги в банке», «Работа принята» — покупателю; «Первая оплата за работу» — мастеру). Сторона — активная роль
    // (`partyDeal`).
    guideProps(user, {
      device,
      scenario: side === "CLIENT" ? "buyer-deal" : "master-deal",
      milestones: (state) => pendingMilestones(user, state, { role: side, dealId: deal.id }),
    }),
  ]);
  const view = cardView({ deal, side, documents, subject, contacts, bank, place, showcase, all: sp.history === "all", device });
  // «Фото в портфолио»: мастеру — по ответу модуля (`portfolioOf`), покупателю — пока он не выбирал, что показать.
  const buyerAsk = side === "CLIENT" && isEnabled("dealPortfolio") && deal.status === "SPLIT_PAYOUT" ? buyerPortfolioStep(deal.id, showcase) : null;
  const step = side === "EXECUTOR" ? portfolioStep(deal.id, portfolio) : buyerAsk;
  return (
    <>
      <DealCardView view={{ ...view, flow: flowView(flow), portfolio: step }} device={device} />
      {seen}
      {guides && <GuideMount {...guides} />}
    </>
  );
}

/**
 * «Ход работ» мастера: отчёты и ссылка на экран нового отчёта. Отчёт добавляется, пока идут работы (`can.addProgress`); в шаге
 * «Сдать работу» ссылка уже стоит под «Сейчас» (`addHref` — `null`) и здесь не повторяется. Ни отчётов, ни возможности
 * добавить (до начала работ, отменённая сделка) — блока нет.
 */
function reportsBlock(deal: DealView, addHref: string | null): CardView["reports"] {
  const items = reportsView(deal.progressReports);
  const add = deal.can.addProgress ? addHref : null;
  if (items.length === 0 && !deal.can.addProgress) return null;
  return { items, addHref: add };
}

/** «Ход работ» покупателя: те же отчёты мастера, только чтение; отчётов нет — блока нет. */
function buyerReports(deal: DealView): CardView["reports"] {
  const items = reportsView(deal.progressReports);
  return items.length > 0 ? { items, addHref: null } : null;
}

type CardInput = {
  deal: DealView;
  side: DealSide;
  documents: Awaited<ReturnType<typeof readDealDocuments>>;
  subject: DealSubject;
  contacts: Awaited<ReturnType<typeof dealContacts>>;
  bank: Awaited<ReturnType<typeof bankConsentState>> | null;
  place: Place;
  showcase: Awaited<ReturnType<typeof getDealShowcase>> | null;
  all: boolean;
  device: Device;
};

/**
 * Мастеру ещё нужно подписать действующий акт от руки (флаг executorHandSignsAct — требования из модуля documents): подпись
 * требуется и её ещё нет. После подписи от руки остаётся ЭЦП — карточка говорит только о ней.
 */
function actNeedsHand(documents: CardInput["documents"], actId: string | null): boolean {
  const mine = documents.find((d) => d.id === actId)?.parties.find((p) => p.party === "EXECUTOR");
  return mine ? mine.required.hand && mine.hand === null : false;
}

/**
 * Смотрящий подписал действующий документ от руки, а ЭЦП ещё нет: карточка говорит, что осталось. Документ, где подпись от
 * руки не требуется (акт мастера без флага), сюда не попадает.
 */
function ecpLeft(documents: CardInput["documents"], side: DealSide, documentId: string | null): boolean {
  const doc = documents.find((d) => d.id === documentId);
  const signedByHand = doc?.parties.some((p) => p.party === side && p.hand !== null) ?? false;
  return doc !== undefined && signedByHand && doc.canSign.ecp;
}

/** Покупатель уже поставил на оферте все свои подписи — мастеру не говорят «когда покупатель подпишет». */
function buyerSigned(documents: CardInput["documents"], contractId: string | null): boolean {
  const buyer = documents.find((d) => d.id === contractId)?.parties.find((p) => p.party === "CLIENT");
  return buyer !== undefined && (!buyer.required.hand || buyer.hand !== null) && (!buyer.required.ecp || buyer.ecp !== null);
}

/** Вид карточки по стороне: таблица «что сейчас», блок денег, другая сторона, ход работ и история — свои у каждой стороны. */
function cardView({ deal, side, documents, subject, contacts, bank, place, showcase, all, device }: CardInput): CardView {
  const master = side === "EXECUTOR";
  const hrefs = dealHrefs(deal.id);
  const chatHref = to(`/chats/${encodeURIComponent(deal.offerId)}`);
  const openDispute = deal.dispute?.status === "OPEN";
  const outcome = resolvedOutcome(deal);
  const ended = dealEnded(deal.status);
  const papers = documentRows(documents, outcome);
  const manual = deal.paymentProvider === "MANUAL";
  // Мастеру — его смета (`deal.estimate` модуля по стороне: цена − гарантия 6%) и журнал; сумм покупателя нет.
  const money = master
    ? masterMoneyView({ block: deal.moneyBlock, estimate: deal.estimate, manual, outcome }, "card")
    : moneyView({ block: deal.moneyBlock, estimate: deal.estimate, snapshot: deal.money, manual, outcome }, "card");
  const now = nowView({
    id: deal.id,
    side,
    next: deal.next,
    contractId: deal.contract?.id ?? null,
    actId: deal.act?.id ?? null,
    actByHand: master && actNeedsHand(documents, deal.act?.id ?? null),
    buyerSigned: master && buyerSigned(documents, deal.contract?.id ?? null),
    paid: master && masterPaid(deal.moneyBlock),
    payTiyn: master ? 0n : money.amount,
    manual,
    bank,
    plannedReadyAt: deal.dates.plannedReadyAt,
    needsPosition: deal.dispute !== null && needsPosition(deal.viewer, deal.dispute),
    cancelled: deal.status === "CANCELLED",
    refundAll: deal.moneyBlock.kind === "refunded",
    disputeOutcome: outcome,
    warrantyUntil: deal.dates.warrantyUntil,
    today: todayAstana(),
    paidAt: deal.dates.paidAt,
    chatHref,
    canDispute: deal.can.openDispute,
    ecpLeft: ecpLeft(documents, side, deal.act?.id ?? deal.contract?.id ?? null),
  });
  // Решение оператора — из «Истории», если его нет в «Сейчас» (спор решён «продолжить»).
  const decision = deal.dispute?.status === "RESOLVED" && now.link?.href !== hrefs.dispute ? { label: t.now.dispute.decision, href: hrefs.dispute } : null;
  return {
    id: deal.id,
    side,
    title: deal.title,
    lead: master ? tm.lead(deal.number) : t.lead(deal.number, deal.executorLabel),
    number: deal.number,
    // Плашка — только у оконченной сделки: у идущей шаг называют «Сейчас» и капсула на фото (в списке и на главной остаются плашки действия и ожидания — `quietChip`).
    chip: ended
      ? dealChip({
          side,
          status: deal.status,
          hasOpenDispute: openDispute,
          next: deal.next,
          payWaitsMaster: payWaitsMaster(deal.next, bank),
          consentMissing: masterConsentMissing(deal.next, bank),
          money: deal.moneyBlock,
          paymentProvider: deal.paymentProvider,
        })
      : null,
    accepted: deal.dates.acceptedAt !== null,
    now,
    steps: dealStepsView({ status: deal.status, signed: deal.dates.signedAt !== null, hasOpenDispute: openDispute }, outcome, side),
    cover: cardCover(deal),
    money: neverPaid(deal.status, deal.moneyBlock) ? null : { ...money, historyHref: money.operations ? hrefs.money : null },
    order: orderRows({
      city: deal.subject.city,
      place: master
        ? { side: "EXECUTOR", signed: deal.dates.signedAt !== null, ...place }
        : { side: "CLIENT", ...place, addressHref: ended ? null : hrefs.address },
      plannedReadyAt: deal.dates.plannedReadyAt,
      durationDays: deal.durationDays,
      warrantyMonths: deal.warrantyMonths,
      warrantyUntil: deal.dates.warrantyUntil,
      // Плановую дату называет «Сейчас»: покупателю — «Мастер изготавливает мебель», мастеру — «Изготовьте мебель и сдайте работу».
      readyShownInNow: (now.kind === "wait-ready" || now.kind === "ready") && deal.dates.plannedReadyAt !== null,
    }),
    ordered: subject,
    roomPhotos: deal.subject.roomPhotos,
    design: designView(deal.design, t.design),
    documents: ended && papers.length === 0 ? null : papers,
    party: {
      contacts,
      ended,
      unpaid: deal.status === "CREATED",
      chatHref,
      buyerName: deal.buyerName,
    },
    delivery: deliveryView(deal.ready, side),
    reports: master ? reportsBlock(deal, now.kind === "ready" ? null : hrefs.progress) : buyerReports(deal),
    review: reviewRows(deal.review),
    // До ответа строки нет: «Изменить» нечего, тот же выбор ждёт на экране отзыва.
    showcase: showcase?.changeable && showcase.answered ? showcaseLine(deal.id, showcase) : null,
    history: { ...historyView(deal.history, { all, limit: HISTORY_SHOWN[device], decision }, side), allHref: hrefs.history },
    actions: {
      cancelText: cancelText({ side, canCancel: deal.can.cancel, status: deal.status, block: deal.moneyBlock, manual }),
      disputeHref: deal.can.openDispute ? hrefs.openDispute : null,
    },
  };
}
