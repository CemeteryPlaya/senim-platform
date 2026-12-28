import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { formatDate } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import {
  ActionDock,
  ButtonLink,
  Card,
  CopyButton,
  List,
  ListRow,
  MapLink,
  Narrow,
  NowNext,
  PageTitle,
  PhotoGallery,
  Section,
  Split,
  Stack,
  StatusChip,
  TextLink,
  Timeline,
} from "@/kit";
import type { CurrentUser } from "@/modules/identity";
import { wasNotifiedAbout } from "@/modules/notifications";
import { getIncomingRequest, getNegotiation, TZ_PATH, type IncomingRequest, type NegotiationView } from "@/modules/requests";
import { isPastDay } from "@/platform/astana";
import { getDevice, type Device } from "@/platform/device";
import { isAppError } from "@/platform/errors";
import { GuideMount } from "../../../_guides/GuideMount";
import { HowItWorksButton } from "../../../_guides/HowItWorksButton";
import { guideProps } from "../../../_guides/screen";
import { requireMaster } from "../../../_shell/auth";
import { to } from "../../../_shell/paths";
import { seenNotices } from "../../../_shell/seen-notices";
import { DesignFiles } from "../../../_parts/DesignFiles";
import { readForMaster, REGISTER } from "../../_parts/approved";
import { GATE_BACK, MasterGate } from "../../_parts/MasterGate";
import { AcceptButton, DeclineInvitationButton, OfferMenu, ProposeButton, WithdrawPriceButton } from "./_parts/MasterOfferActions";
import { MasterMoney } from "./_parts/MasterMoney";
import { OfferForm } from "./_parts/OfferForm";
import { PreExtras, PreFlow, PreStep } from "./_parts/PreContract";
import { requestView, type RequestViewModel } from "./_parts/request-view";

const t = ru.app.masterOffer;

// В заголовке вкладки — только «Заявка»: название и номер заявки туда не идут.
export const metadata: Metadata = { title: t.metaTitle };

/** Строка под сроком: к какой дате нужно покупателю; дата прошла — так и говорим, чтобы мастер назвал свой срок. */
const wantedLine = (date: Date | null): string | null => date && (isPastDay(date) ? t.form.wantedPassed : t.form.wanted)(formatDate(date));

type Props = { params: Promise<{ id: string }> };

/**
 * Заявка и торг по своему предложению. Чужая и несуществующая заявка (модуль: не видна мастеру и своего предложения нет)
 * — 404, а если о ней приходило уведомление — `null`: её закрыли или отдали другому, и «не найдена» выглядело бы поломкой. Торг читается на пути ТЗ, когда своё предложение есть и форма не нужна; у заявки сценария до оферты (флаг
 * preContractFlows) торга нет — её шаги (залог, замер, проект) приходят в `request.pre` и `myOffer.measurement`.
 */
async function load(user: CurrentUser, id: string): Promise<{ request: IncomingRequest; negotiation: NegotiationView | null } | null> {
  let request: IncomingRequest;
  try {
    request = await getIncomingRequest(user, id);
  } catch (e) {
    if (!isAppError(e) || e.code !== "NOT_FOUND") throw e;
    if (await wasNotifiedAbout(user.id, `/executor/requests/${id}`)) return null;
    notFound();
  }
  const composing = request.canOffer && (!request.myOffer || request.retryAllowed);
  const offer = request.myOffer;
  const negotiation = offer && !composing && request.path === TZ_PATH ? await getNegotiation(user, { offerId: offer.id }) : null;
  return { request, negotiation };
}

/** Главное действие торга (не больше одного) — единственная кнопка дока. У формы своя кнопка: её док рисует форма. */
function Actions({ view, device }: { view: RequestViewModel; device: Device }) {
  const { primary, offerId } = view;
  if (!primary || primary.kind === "send") return null;
  return (
    <ActionDock>
      {primary.kind === "accept" && offerId && (
        <AcceptButton
          device={device}
          offerId={offerId}
          proposalId={primary.proposalId}
          label={primary.label}
          confirmTitle={primary.confirmTitle}
          confirmDescription={primary.confirmDescription}
        />
      )}
      {primary.kind === "propose" && offerId && <ProposeButton device={device} offerId={offerId} primary description={view.proposeDescription} />}
      {primary.kind === "deal" && <ButtonLink href={primary.href}>{primary.label}</ButtonLink>}
    </ActionDock>
  );
}

/**
 * Второстепенное действие («Предложить свою цену», «Отозвать мою цену» или ссылка) — тихой кнопкой-ссылкой по левой линии;
 * под ним — переписка («Написать покупателю», у закрытого торга — «Переписка»). Обёртка-ряд: в колонке кнопка растянулась
 * бы на всю ширину.
 */
function Secondary({ view, device }: { view: RequestViewModel; device: Device }) {
  const { secondary, offerId } = view;
  const chat = view.chat && <TextLink href={view.chat.href}>{view.chat.label}</TextLink>;
  const decline = view.declineInvitation && <DeclineInvitationButton device={device} requestId={view.declineInvitation.requestId} />;
  if (!secondary) {
    if (!decline && !chat) return null;
    return (
      <div className="flex flex-col">
        <div className="flex">{decline}</div>
        {chat}
      </div>
    );
  }
  const action =
    secondary.kind === "link" ? (
      <TextLink href={secondary.href}>{secondary.label}</TextLink>
    ) : (
      offerId && (
        <div className="flex">
          {secondary.kind === "propose" ? (
            <ProposeButton device={device} offerId={offerId} primary={false} description={view.proposeDescription} />
          ) : (
            <WithdrawPriceButton device={device} offerId={offerId} proposalId={secondary.proposalId} />
          )}
        </div>
      )
    );
  return (
    <div className="flex flex-col">
      {action}
      {decline && <div className="flex">{decline}</div>}
      {chat}
    </div>
  );
}

/** Что нужно покупателю: сводка, фото помещения, его дизайн-проект, строка о контактах покупателя (у закрытого торга её нет). */
function Request({ view }: { view: RequestViewModel }) {
  return (
    <Section title={t.request.title}>
      <Card padded={false}>
        <List>
          {view.details.map((row) => (
            <ListRow
              key={row.label}
              label={row.label}
              value={
                row.map ? (
                  <span className="flex flex-col items-start">
                    <span>{row.value}</span>
                    <MapLink point={row.map.point} address={row.map.address} />
                  </span>
                ) : (
                  row.value
                )
              }
              stacked={row.stacked}
            />
          ))}
        </List>
      </Card>
      {view.photos.length > 0 && (
        <Card>
          <Stack>
            <h3 className="text-sub text-muted">{t.request.photos}</h3>
            {/* По снимку называют цену: он нажимается и открывается на весь экран, как в отчётах сделки. */}
            <PhotoGallery layout="strip" label={t.request.photos} photos={view.photos.map((photo) => ({ src: photo.src, alt: photo.alt, caption: t.request.photos }))} />
          </Stack>
        </Card>
      )}
      {view.design && <DesignFiles title={t.request.design.title} view={view.design} />}
      {view.contactsNote && <p className="text-sub text-muted">{view.contactsNote}</p>}
    </Section>
  );
}

function Conditions({ view }: { view: RequestViewModel }) {
  if (view.conditions.length === 0) return null;
  return (
    <Section title={t.conditions.title}>
      <Card padded={false}>
        <List>
          {view.conditions.map((row) => (
            <ListRow
              key={row.label}
              label={row.label}
              stacked={row.stacked}
              value={row.stacked ? <span className="whitespace-pre-line">{row.value}</span> : row.value}
            />
          ))}
        </List>
      </Card>
    </Section>
  );
}

function History({ view }: { view: RequestViewModel }) {
  if (view.history.length === 0) return null;
  return (
    <Section title={t.history.title}>
      <Card>
        <Timeline
          label={t.history.title}
          items={view.history.map((item) => ({ title: item.title, time: item.time, text: item.text, amount: item.amountTiyn }))}
        />
      </Card>
    </Section>
  );
}

/**
 * Заголовок: название заявки, номер и «Прямая заявка вам»; «Назад» — к заявкам; меню отзыва — справа, пока торг идёт.
 * «Как это работает» (спека 2026-12-15, §4.4) — на телефоне в строке заголовка; на компьютере она в шапке оболочки.
 */
function Title({ view, device }: { view: RequestViewModel; device: Device }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <PageTitle
          title={view.title}
          back={view.back}
          trailing={device === "mobile" ? <HowItWorksButton variant="compact" /> : undefined}
          lead={
            <span className="flex flex-col items-start gap-2">
              <span className="flex flex-wrap items-center gap-x-1">
                <span>{view.lead.number}</span>
                <CopyButton value={view.lead.number} label={t.copyNumber} />
                {view.lead.published && <span>{view.lead.published}</span>}
              </span>
              {view.lead.direct && <StatusChip tone="accent">{view.lead.direct}</StatusChip>}
              {view.lead.sizes && <StatusChip tone="neutral">{view.lead.sizes}</StatusChip>}
              {view.lead.invited && <StatusChip tone="accent">{view.lead.invited}</StatusChip>}
            </span>
          }
        />
      </div>
      {view.withdrawOffer && <OfferMenu device={device} offerId={view.withdrawOffer.offerId} />}
    </div>
  );
}

/** О заявке приходило уведомление, но она уже закрыта или отдана другому: ни названия, ни подробностей. */
function Gone() {
  return (
    <Narrow>
      <Stack gap="section">
        <PageTitle title={t.gateTitle} back={{ href: to("/executor/requests"), label: t.back }} />
        <NowNext now={t.now.gone} />
        <ActionDock>
          <ButtonLink href={to("/executor/requests")}>{t.actions.toRequests}</ButtonLink>
        </ActionDock>
      </Stack>
    </Narrow>
  );
}

/**
 * Заявка глазами мастера (`/executor/requests/<id>`): что нужно покупателю, форма предложения с живым расчётом
 * «Вы получите», затем торг цены зеркально экрану покупателя (принять цену покупателя — сделка с офертой; своя цена;
 * отозвать цену или предложение целиком). Первая карточка — «Сейчас / Дальше», одно главное действие. Покупатель не
 * назван: имя и контакты, адрес и точку модуль отдаёт только после того, как цена принята. Смета — `partyEstimate
 * ("EXECUTOR")` модуля: мастер видит цену, «Гарантия оплаты и клиента (6%)» и «Вы получите»; защиты сделки и суммы к
 * оплате покупателя здесь нет. Неодобренный мастер — экран статуса. Заявка сценария до оферты (флаг preContractFlows):
 * в форме — условия замера, вместо торга — шаг сценария (залог, замер, итоговая цена, проект, ожидание согласия покупателя,
 * «Сделка не состоялась») и этапы заявки; флаг выключен — этих блоков нет.
 * Телефон — одна колонка, главное действие в доке последним; компьютер — `Split`: слева «Сейчас», торг и заявка, справа
 * деньги (или форма) и своё предложение. Подсказка «Назовите цену» (сценарий `master-request`, спека 2026-12-15, §4.2) —
 * только пока на экране форма предложения: отметки читаются вместе с заявкой.
 */
export default async function MasterRequestPage({ params }: Props) {
  const { id } = await params;
  const { user, status } = await requireMaster(to(`/executor/requests/${encodeURIComponent(id)}`));
  const device = await getDevice();
  const read = await readForMaster(user, status, () => Promise.all([load(user, id), guideProps(user, { device, scenario: "master-request" })]));
  if ("gate" in read) {
    if (read.gate === "none") redirect(REGISTER);
    return <MasterGate status={read.gate} title={t.gateTitle} device={device} back={GATE_BACK} />;
  }

  const [loaded, guideRead] = read.data;
  const seen = await seenNotices(user.id, `/executor/requests/${id}`);
  if (loaded === null) {
    return (
      <>
        {seen}
        <Gone />
      </>
    );
  }
  const { request, negotiation } = loaded;
  const view = requestView(request, negotiation);
  // Сценарий говорит о форме цены: нет формы — нет и подсказки.
  const guides = view.primary?.kind === "send" ? guideRead : null;
  const mount = (
    <>
      {seen}
      {guides && <GuideMount {...guides} />}
    </>
  );
  const title = <Title view={view} device={device} />;
  const now = <NowNext now={view.now} {...(view.next ? { next: view.next } : {})} />;
  const secondary = <Secondary view={view} device={device} />;
  const money = view.money && <MasterMoney money={view.money} device={device} />;
  const terms = request.path !== TZ_PATH && request.pre ? { terms: request.defaults.measurementTerms, fee: request.defaults.measurementFee } : undefined;
  const form = view.primary?.kind === "send" && <OfferForm requestId={request.id} device={device} wanted={wantedLine(request.desiredDate)} {...(terms ? { terms } : {})} />;
  const extras = view.pre && <PreExtras pre={view.pre} device={device} />;
  const step = view.pre && <PreStep block={view.pre.block} device={device} />;
  const flow = <PreFlow flow={view.flow} />;

  if (device === "desktop") {
    return (
      <>
        <Stack gap="section">
          {title}
          <Split
            main={
              <Stack gap="section">
                <Stack>
                  {now}
                  <Actions view={view} device={device} />
                  {secondary}
                </Stack>
                {extras}
                {flow}
                <Request view={view} />
                <History view={view} />
              </Stack>
            }
            aside={
              <Stack gap="section">
                {form || money || step}
                <Conditions view={view} />
              </Stack>
            }
          />
        </Stack>
        {mount}
      </>
    );
  }

  return (
    <>
      <Stack gap="section">
        {title}
        <Stack gap="tight">
          {now}
          {secondary}
        </Stack>
        {money}
        {extras}
        {flow}
        <Conditions view={view} />
        <Request view={view} />
        <History view={view} />
        {form}
        {step}
        <Actions view={view} device={device} />
      </Stack>
      {mount}
    </>
  );
}
