import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import type { RequestStatus } from "@/generated/prisma/enums";
import { formatDayMonth } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { isWorkingMaster } from "@/modules/identity";
import { getClientRequest, getDraft, listInvitations, listOffers, myOfferStates, REQUEST_TRANSITIONS } from "@/modules/requests";
import { pushPublicKey } from "@/modules/notifications";
import { getDevice } from "@/platform/device";
import { isAppError } from "@/platform/errors";
import { GuideMount } from "../../_guides/GuideMount";
import { guideProps } from "../../_guides/screen";
import { buyerIdentityOf } from "../../_parts/buyer-identity";
import { pageHref, requireBuyer } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { seenNotices } from "../../_shell/seen-notices";
import { designView } from "../../_parts/design-files";
import { requestState, withChoosable } from "../../_parts/request-state";
import { datePassedNotice, detailRows, draftHref, invitationRows, missingRow, nowView, offersGuide, offersView, parseSort, photoView, sentNotice, type OfferInput } from "./_parts/card-view";
import { buyerPreView, withPre } from "./_parts/pre-view";
import { RequestCardView, type CardView } from "./_parts/RequestCardView";

export const metadata: Metadata = { title: ru.app.requestCard.metaTitle };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const one = (value: string | string[] | undefined): string | undefined => (typeof value === "string" ? value : undefined);

/** Чужая и несуществующая заявка — NOT_FOUND модуля — это 404; прочие ошибки идут дальше. */
async function orNotFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (e) {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  }
}

/** Отмена разрешена, когда её разрешает таблица переходов заявки для заказчика. */
const cancellable = (status: RequestStatus): boolean =>
  REQUEST_TRANSITIONS.some((rule) => rule.action === "cancel" && rule.who.includes("CLIENT") && (rule.from as readonly RequestStatus[]).includes(status));

/**
 * Карточка заявки покупателя: что сейчас, предложения мастеров (сортировка в адресе `?sort=`), что в заявке, отмена в меню.
 * Мастер — «Исполнитель №N», как отдаёт модуль. Выбрать мастера можно на экране предложения (торг и «Принять цену»);
 * здесь — переход к нему. Черновик ведёт в мастер заявки. Сценарий до оферты (флаг preContractFlows): этапы заявки, шаг
 * сценария (залог, замер, проект, согласие на оферту) и его действие — `buyerPreView`; выбрать мастера — на экране
 * предложения («Выбрать и перейти к замеру»). Флаг выключен — этих блоков нет.
 */
export default async function RequestCardPage({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireBuyer(pageHref(`/requests/${encodeURIComponent(id)}`, sp));
  const request = await orNotFound(getClientRequest(user, id));
  if (request.status === "DRAFT") redirect(draftHref(id));
  // Удалённый черновик («назад» браузера после удаления): отменённой заявкой он не был, и отправить его заново нельзя.
  if (request.status === "CANCELLED" && request.publishedAt === null) redirect(to("/requests"));

  const sort = parseSort(one(sp.sort));
  const device = await getDevice();
  // Подсказки (спека 2026-12-15, §4.2): сценарий «buyer-offers» — только пока заявка ждёт цен (`offersGuide`).
  const scenario = offersGuide(request.status);
  // Фото помещения и мастер прямой заявки приходят от модуля вместе с «черновиком» (то же чтение своей заявки); действующие
  // цены и состояние предложений — лёгким чтением `myOfferStates` (цена торга или сделки, а не первая цена отклика).
  const [seen, offers, own, states, invitations, guides] = await Promise.all([
    seenNotices(user.id, `/requests/${id}`),
    orNotFound(listOffers(user, { requestId: id, sort })),
    orNotFound(getDraft(user, id)),
    orNotFound(myOfferStates(user, { requestId: id })),
    orNotFound(listInvitations(user, id)),
    scenario ? guideProps(user, { device, scenario }) : Promise.resolve(null),
  ]);

  // Сценарий до оферты (флаг preContractFlows; без флага модуль `pre` не отдаёт): торга нет, предложение действует, пока
  // его можно выбрать — отправлено и заявка открыта.
  const pre = buyerPreView(request);
  const live = withChoosable(states, request.status, pre !== null);
  const stateOf = new Map(live.map((s) => [s.offerId, s]));
  const inputs: OfferInput[] = offers.map((o) => {
    const st = stateOf.get(o.id);
    return { ...o, live: st?.live ?? false, priceTiyn: st?.priceTiyn ?? o.priceTiyn, withDeal: (st?.deal ?? null) !== null, open: st?.open ?? null };
  });
  // Одно состояние заявки на всех экранах: «Пришло N предложений» — только действующие (торг по ним идёт).
  const state = requestState({ status: request.status, offers: live });
  const notice = sentNotice(one(sp.sent) === "1", request.status, request.mode, state.liveOffers);
  const withoutSent = Object.fromEntries(Object.entries(sp).filter(([key]) => key !== "sent"));
  const base = nowView({
    id,
    mode: request.mode,
    path: request.path,
    state,
    dealId: request.deal?.id ?? null,
    chosenOfferId: request.chosen?.id ?? null,
    publishedAt: request.publishedAt,
    now: new Date(),
  });
  const missing = missingRow({
    title: request.title,
    details: request.details,
    photos: own.photos.length,
    sizesInFiles: request.design.length > 0 || (pre?.siteRows ?? []).length > 0,
  });
  // Мастер в деле прежнюю заявку заново не отправит (ADR-023): ни кнопки, ни совета.
  const repeat = state.kind === "cancelled" && !isWorkingMaster(user.executor);
  const card = withPre(base, pre);
  const now = state.kind === "cancelled" && !repeat ? { ...card, next: undefined } : card;
  const view: CardView = {
    id,
    title: request.title,
    number: request.number,
    sentOn: request.publishedAt && formatDayMonth(request.publishedAt),
    sent: notice && { ...notice, href: pageHref(`/requests/${encodeURIComponent(id)}`, withoutSent) },
    now,
    datePassed: datePassedNotice(state.kind, request.desiredDate),
    repeat,
    push: state.kind === "waiting" && pushPublicKey() !== null,
    invitations: invitationRows(invitations, request.status),
    offers: offersView({ id, status: request.status, pre: pre !== null }, inputs, sort),
    details: [
      ...detailRows({
        style: request.style,
        segment: request.segment,
        details: request.details,
        city: request.city,
        desiredDate: own.desiredDate,
        wishes: request.wishes,
        directLabel: request.mode === "DIRECT" ? own.targetLabel : null,
      }),
      ...(pre?.siteRows ?? []),
      ...(missing ? [missing] : []),
    ],
    photos: photoView(own.photos),
    // Свой дизайн-проект: покупатель-загрузчик видит и скрытые оператором файлы — с пометкой.
    design: designView(request.design, ru.app.requests.wizard.room.design),
    cancel: cancellable(request.status) ? { offersCount: state.liveOffers, direct: request.mode === "DIRECT" } : null,
    pre,
  };
  // ФИО и ИИН покупателя (спека 2026-12-13, п. 7.3): без них согласие на оферту спрашивает их в окне.
  return (
    <>
      <RequestCardView view={view} device={device} identity={buyerIdentityOf(user)} />
      {seen}
      {guides && <GuideMount {...guides} />}
    </>
  );
}
