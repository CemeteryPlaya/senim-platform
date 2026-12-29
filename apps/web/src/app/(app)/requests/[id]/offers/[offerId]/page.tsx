import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ru } from "@/i18n/ru";
import {
  ActionDock,
  ButtonLink,
  Card,
  List,
  ListItem,
  ListRow,
  MoneyPanel,
  NowNext,
  PageTitle,
  Rating,
  Section,
  Split,
  Stack,
  TextLink,
  Timeline,
} from "@/kit";
import type { CurrentUser } from "@/modules/identity";
import { getClientRequest, getNegotiation, getOfferForClient, TZ_PATH } from "@/modules/requests";
import { getDevice, type Device } from "@/platform/device";
import { isAppError } from "@/platform/errors";
import { isEnabled } from "@/platform/features";
import { buyerIdentityOf, type BuyerIdentity } from "../../../../_parts/buyer-identity";
import { requireBuyer } from "../../../../_shell/auth";
import { to } from "../../../../_shell/paths";
import { AcceptButton, ChooseButton, ProposeButton, WithdrawButton } from "./_parts/OfferActions";
import { offerView, preOfferView, reviewsView, type OfferViewModel, type ReviewView } from "./_parts/offer-view";

const t = ru.app.offer;

// В заголовке вкладки — только «Предложение мастера»: подпись мастера (в режиме «имя показано» — наименование) туда не идёт.
export const metadata: Metadata = { title: t.metaTitle };

type Props = { params: Promise<{ id: string; offerId: string }> };

/**
 * Предложение и торг одного отклика своей заявки. Чужая или несуществующая заявка — 404. Своя заявка, а предложения нет
 * (мастер отозвал его целиком — модуль такие не отдаёт, или адрес устарел) — на карточку заявки.
 */
async function load(user: CurrentUser, requestId: string, offerId: string) {
  try {
    const offer = await getOfferForClient(user, { requestId, offerId });
    const negotiation = await getNegotiation(user, { offerId: offer.id });
    return { offer, negotiation };
  } catch (e) {
    if (!isAppError(e) || e.code !== "NOT_FOUND") throw e;
  }
  const own = await getClientRequest(user, requestId).then(
    () => true,
    (e: unknown) => {
      if (isAppError(e) && e.code === "NOT_FOUND") return false;
      throw e;
    },
  );
  if (own) redirect(to(`/requests/${encodeURIComponent(requestId)}`));
  notFound();
}

/**
 * Главное действие (не больше одного) — единственная кнопка дока; дети дока — кнопки напрямую. `identity` — ФИО и ИИН
 * покупателя: без них «Принять цену» и «Предложить свою цену» спрашивают их в своём окне.
 */
function Actions({ view, device, offerId, requestId, identity }: { view: OfferViewModel; device: Device; offerId: string; requestId: string; identity: BuyerIdentity }) {
  const { primary } = view;
  if (!primary) return null;
  return (
    <ActionDock>
      {primary.kind === "choose" && (
        <ChooseButton
          device={device}
          requestId={requestId}
          offerId={offerId}
          label={primary.label}
          confirmTitle={primary.confirmTitle}
          confirmDescription={primary.confirmDescription}
        />
      )}
      {primary.kind === "accept" && (
        <AcceptButton
          device={device}
          offerId={offerId}
          proposalId={primary.proposalId}
          label={primary.label}
          confirmTitle={primary.confirmTitle}
          confirmDescription={primary.confirmDescription}
          identity={identity}
        />
      )}
      {primary.kind === "propose" && (
        <ProposeButton device={device} offerId={offerId} primary description={view.proposeDescription} masterPrice={view.masterPrice} identity={identity} />
      )}
      {primary.kind === "deal" && <ButtonLink href={primary.href}>{primary.label}</ButtonLink>}
    </ActionDock>
  );
}

/**
 * Второстепенное действие торга («Предложить свою цену» или «Отозвать мою цену») — тихой кнопкой-ссылкой по левой линии;
 * у закрытого торга — ссылка к заявке.
 * Обёртка-ряд: в колонке кнопка растянулась бы на всю ширину, и подпись встала бы по центру.
 */
function Secondary({ view, device, offerId, identity }: { view: OfferViewModel; device: Device; offerId: string; identity: BuyerIdentity }) {
  const { secondary } = view;
  if (!secondary) return null;
  if (secondary.kind === "link") return <TextLink href={secondary.href}>{secondary.label}</TextLink>;
  return (
    <div className="flex">
      {secondary.kind === "propose" ? (
        <ProposeButton
          device={device}
          offerId={offerId}
          primary={false}
          description={view.proposeDescription}
          masterPrice={view.masterPrice}
          identity={identity}
        />
      ) : (
        <WithdrawButton device={device} proposalId={secondary.proposalId} />
      )}
    </div>
  );
}

/**
 * Смета покупателя: «К оплате» крупно и подпись «К оплате, без доплат» с пояснением под суммой (ADR-015: цена и итог
 * совпадают, строк с той же суммой нет). Суммы — из модуля.
 */
function Money({ view, device }: { view: OfferViewModel; device: Device }) {
  const money = view.money;
  if (!money) return null;
  const explain = {
    label: t.money.explain.label,
    title: t.money.explain.title,
    body: (
      <Stack>
        {t.money.explain.paragraphs.map((text) => (
          <p key={text} className="text-body text-ink">
            {text}
          </p>
        ))}
      </Stack>
    ),
  };
  return (
    <MoneyPanel
      tone="awaiting"
      title={money.title}
      amount={money.amountTiyn}
      {...(money.caption ? { caption: { text: money.caption, explain } } : {})}
      rows={money.rows.map((row) => ({
        label: row.label,
        amount: row.amountTiyn,
        ...(row.total ? { total: true } : {}),
        ...(row.explain ? { explain } : {}),
      }))}
      device={device}
    />
  );
}

/** Совет уточнить размеры до принятия цены и ссылка на переписку: под суммой, обычным текстом. */
function SizesHint({ view }: { view: OfferViewModel }) {
  if (!view.sizesHint) return null;
  return (
    <div>
      <p className="max-w-measure text-body text-ink">{view.sizesHint}</p>
      <TextLink href={view.chatHref}>{t.actions.chat}</TextLink>
    </div>
  );
}

function Conditions({ view }: { view: OfferViewModel }) {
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

/** Об исполнителе: рейтинг и сделки; профиль с работами и переписка — ссылками. Имени и контактов здесь нет. */
function Executor({ view }: { view: OfferViewModel }) {
  const ex = view.executor;
  return (
    <Section title={t.executor.title}>
      <Card padded={false}>
        <List>
          <ListRow label={t.executor.rating} value={<Rating value={ex.rating.value} count={ex.rating.count} />} />
          <ListRow label={t.executor.deals} value={String(ex.deals)} />
        </List>
        <div className="flex flex-col border-t border-line px-4">
          <TextLink href={ex.profileHref}>{t.actions.profile}</TextLink>
          <TextLink href={view.chatHref}>{t.actions.chat}</TextLink>
        </div>
      </Card>
    </Section>
  );
}

/** «Отзывы» (флаг reviews): последние отзывы о мастере — оценка, текст и дата; пусто — одной строкой. */
function Reviews({ reviews }: { reviews: ReviewView[] | null }) {
  if (!reviews) return null;
  return (
    <Section title={t.reviews.title}>
      {reviews.length === 0 ? (
        <p className="text-body text-muted">{t.reviews.empty}</p>
      ) : (
        <Card padded={false}>
          <List>
            {reviews.map((r) => (
              <ListItem key={r.id}>
                <figure className="m-0 flex flex-col gap-1 px-card py-3">
                  <p className="flex flex-wrap gap-x-3 text-sub">
                    <span className="text-ink">{r.rating}</span>
                    <span className="text-muted">{r.date}</span>
                  </p>
                  {r.text && <blockquote className="m-0 whitespace-pre-line text-body text-ink">{r.text}</blockquote>}
                </figure>
              </ListItem>
            ))}
          </List>
        </Card>
      )}
    </Section>
  );
}

function History({ view }: { view: OfferViewModel }) {
  if (view.history.length === 0) return null;
  return (
    <Section title={t.history.title}>
      <Card>
        <Timeline
          label={t.history.title}
          items={view.history.map((item) => ({ title: item.title, time: item.time, ...(item.text ? { text: item.text } : {}), amount: item.amountTiyn }))}
        />
      </Card>
    </Section>
  );
}

/**
 * Предложение мастера и торг цены (путь ТЗ, ADR-009): покупатель принимает цену — создаётся сделка с офертой.
 * Первая карточка — «Сейчас / Дальше» по состоянию торга (`offerState`), одно главное действие: «Принять X», «Предложить
 * свою цену» (когда открытой цены нет) или «Открыть сделку»; второстепенное — тихой кнопкой-ссылкой под «Сейчас».
 * У сделки блока денег нет: статус и деньги сделки — на её экране (из журнала). Смета — `partyEstimate` модуля (цена и к оплате —
 * без доплат, ADR-015). Мастер — «Исполнитель №N» (как отдаёт модуль), без контактов. Чата здесь нет — ссылка на экран
 * переписки. Сценарий до оферты (флаг preContractFlows) — `preOfferView`: торга нет, цена предварительная, главное действие —
 * «Выбрать и перейти к замеру». Флаг reviews — раздел «Отзывы» о мастере (как в v1). «Показать телефон» (флаг
 * clientPhoneConsent) — в переписке, как в v1.
 * Телефон — одна колонка, действие в доке последним; компьютер — `Split`: слева торг и условия, справа деньги и мастер.
 */
export default async function OfferPage({ params }: Props) {
  const { id, offerId } = await params;
  const user = await requireBuyer(to(`/requests/${encodeURIComponent(id)}/offers/${encodeURIComponent(offerId)}`));
  const { offer, negotiation } = await load(user, id, offerId);
  const device = await getDevice();
  // Сценарий до оферты (флаг preContractFlows): торга нет — выбор мастера и шаги заявки; без флага — экран торга как был.
  const pre = isEnabled("preContractFlows") && offer.request.path !== TZ_PATH ? await getClientRequest(user, id) : null;
  const view = (pre && preOfferView(offer, { chosenOfferId: pre.chosen?.id ?? null, dealId: pre.deal?.id ?? null })) || offerView(offer, negotiation);
  const reviews = reviewsView(offer.reviews, isEnabled("reviews"));
  const title = <PageTitle title={view.title} back={view.back} lead={view.executorLabel} />;
  const now = <NowNext now={view.now} next={view.next} />;
  // ФИО и ИИН покупателя (спека 2026-12-13, п. 7.3): без них сделка не создаётся — их спрашивают окна принятия и своей цены.
  const identity = buyerIdentityOf(user);
  const secondary = <Secondary view={view} device={device} offerId={offer.id} identity={identity} />;

  if (device === "desktop") {
    return (
      <Stack gap="section">
        {title}
        <Split
          main={
            <Stack gap="section">
              <Stack>
                {now}
                <Actions view={view} device={device} offerId={offer.id} requestId={offer.request.id} identity={identity} />
                {secondary}
              </Stack>
              <Conditions view={view} />
              <History view={view} />
            </Stack>
          }
          aside={
            <Stack gap="section">
              <Stack>
                <Money view={view} device={device} />
                <SizesHint view={view} />
              </Stack>
              <Executor view={view} />
              <Reviews reviews={reviews} />
            </Stack>
          }
        />
      </Stack>
    );
  }

  return (
    <Stack gap="section">
      {title}
      <Stack gap="tight">
        {now}
        {secondary}
      </Stack>
      <Stack>
        <Money view={view} device={device} />
        <SizesHint view={view} />
      </Stack>
      <Conditions view={view} />
      <Executor view={view} />
      <Reviews reviews={reviews} />
      <History view={view} />
      <Actions view={view} device={device} offerId={offer.id} requestId={offer.request.id} identity={identity} />
    </Stack>
  );
}
