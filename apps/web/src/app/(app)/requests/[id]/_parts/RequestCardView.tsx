import { ru } from "@/i18n/ru";
import { ChevronRight } from "lucide-react";
import { ActionDock, ButtonLink, Card, IntentLink, List, ListItem, ListRow, Money, Notice, NowNext, PageTitle, PhotoSlot, Rating, Section, Segmented, Split, Stack, StatusChip } from "@/kit";
import type { Device } from "@/platform/device";
import { HowItWorksButton } from "../../../_guides/HowItWorksButton";
import type { BuyerIdentity } from "../../../_parts/buyer-identity";
import { to } from "../../../_shell/paths";
import type { DesignView } from "../../../_parts/design-files";
import { DesignFiles } from "../../../_parts/DesignFiles";
import { chooseOfferSort } from "../actions";
import { sortOptions, type DetailRow, type InvitationRow, type NowView, type OffersView } from "./card-view";
import { PreFlow, PreSecondary, PreSections, PreStep } from "./PreContract";
import type { BuyerPreView } from "./pre-view";
import { RepeatRequest } from "./RepeatRequest";
import { RequestActions } from "./RequestActions";
import { SentNotice } from "./SentNotice";

const t = ru.app.requestCard;

/** Всё, что нужно показать, готовым: страница читает модули, вид ничего не читает и не считает. */
export type CardView = {
  id: string;
  title: string;
  number: number;
  /** Когда отправлена («12 ноября») — рядом с номером. */
  sentOn: string | null;
  sent: { title: string; text: string; href: string } | null;
  /** «Сейчас / Дальше»: состояние заявки говорит она — плашки в шапке нет (повторяла бы её). */
  now: NowView;
  /** Дата, к которой нужна мебель, прошла, а заявка открыта: плашка под «Сейчас». */
  datePassed: { title: string; text: string } | null;
  /** Заявка отменена: главное действие — «Отправить заново с изменениями». */
  repeat: boolean;
  /** Ждём предложений, и уведомления в браузере можно включить: ссылка туда, где они включаются. */
  push: boolean;
  offers: OffersView;
  /** Приглашённые мастера; пусто — раздела нет. */
  invitations: InvitationRow[];
  details: DetailRow[];
  photos: { id: string; src: string; alt: string }[];
  /** Свой дизайн-проект покупателя (скрытые оператором — с пометкой); `null` — файлов нет, раздела нет. */
  design: DesignView | null;
  /** Отмена разрешена: показываем «Действия»; число предложений и `noRepeat` (заново не отправить) — для текста последствий. */
  cancel: { offersCount: number; direct: boolean; noRepeat: boolean } | null;
  /** Шаг сценария до оферты (флаг preContractFlows); `null` — путь ТЗ или флаг выключен: блоков нет. */
  pre: BuyerPreView | null;
};

/** Второстепенное действие открытой заявки («Посмотреть мастеров», «Написать в поддержку», «Включить уведомления»): тихая ссылка по левой линии. */
function Secondary({ link }: { link: NowView["secondary"] }) {
  if (!link) return null;
  return (
    <div>
      <ButtonLink href={link.href} variant="quiet" flush>
        {link.label}
      </ButtonLink>
    </div>
  );
}

function Offers({ view }: { view: CardView }) {
  const { offers } = view;
  if (!offers.shown) return null;
  return (
    <Section title={t.offers.section(offers.rows.length)}>
      {offers.sortable && (
        <form>
          <Segmented
            legend={t.offers.sortLegend}
            legendHidden
            value={offers.sort}
            options={sortOptions().map((o) => ({ ...o, formAction: chooseOfferSort.bind(null, view.id, o.value) }))}
          />
        </form>
      )}
      {/* Цели подсказки «buyer-offers» (спека 2026-12-15, §4.2): список цен и первая цена списка. */}
      <div data-guide="offers-list" className="rounded-card">
        <Card padded={false}>
          <List>
            {offers.rows.map((row, index) => (
              <ListItem key={row.id}>
                <IntentLink
                  href={row.href}
                  data-guide={index === 0 ? "offer-card" : undefined}
                  className="flex w-full items-center gap-3 px-card py-3 text-body no-underline transition-colors duration-100 hover:bg-canvas active:bg-line"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    {/* Имя и цена в одной строке; условия — отдельной строкой под ними: цены сравниваются взглядом по правому краю. */}
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 text-headline wrap-break-word text-ink">{row.label}</span>
                      {/* У предложения со сделкой — цена сделки с подписью под ней; у остальных — действующая цена мастера. */}
                      <span className="flex shrink-0 flex-col items-end">
                        <Money tiyn={row.priceTiyn} />
                        {row.priceLabel && <span className="text-sub text-muted">{row.priceLabel}</span>}
                      </span>
                    </span>
                    <Rating value={row.rating.value} count={row.rating.count} />
                    <span className="flex flex-wrap gap-x-3 text-sub text-muted">
                      {row.terms.map((part) => (
                        <span key={part} className="whitespace-nowrap">
                          {part}
                        </span>
                      ))}
                    </span>
                    {row.bargain && <span className="text-sub wrap-break-word text-ink">{row.bargain}</span>}
                    {row.measurement && <span className="text-sub wrap-break-word text-muted">{row.measurement}</span>}
                    {row.chip && (
                      <span>
                        <StatusChip tone={row.chip.tone}>{row.chip.text}</StatusChip>
                      </span>
                    )}
                  </span>
                  <ChevronRight aria-hidden className="size-5 shrink-0 text-muted" />
                </IntentLink>
              </ListItem>
            ))}
          </List>
        </Card>
      </div>
      {/* «Посмотреть мастеров» — после пришедших предложений: сначала то, что уже прислали, потом — искать ещё. */}
      <Secondary link={view.now.secondary} />
    </Section>
  );
}

/** «Приглашённые мастера»: мастер — ссылкой на его страницу, под ним — ответ на приглашение. */
function Invitations({ view }: { view: CardView }) {
  if (view.invitations.length === 0) return null;
  return (
    <Section title={t.invitations.section}>
      <Card padded={false}>
        <List>
          {view.invitations.map((row) => (
            <ListItem key={row.key}>
              <IntentLink
                href={row.href}
                className="flex w-full items-center gap-3 px-card py-3 text-body no-underline transition-colors duration-100 hover:bg-canvas active:bg-line"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="min-w-0 text-headline wrap-break-word text-ink">{row.label}</span>
                  <span className="text-sub wrap-break-word text-muted">{row.status}</span>
                </span>
                <ChevronRight aria-hidden className="size-5 shrink-0 text-muted" />
              </IntentLink>
            </ListItem>
          ))}
        </List>
      </Card>
    </Section>
  );
}

function Details({ view }: { view: CardView }) {
  return (
    <Section title={t.details.section}>
      <Card padded={false}>
        <List>
          {view.details.map((row) => (
            <ListRow key={row.label} label={row.label} value={row.value} stacked={row.stacked} />
          ))}
        </List>
      </Card>
      {view.photos.length > 0 && (
        <Card>
          <Stack>
            <h3 className="text-sub text-muted">{t.details.photos}</h3>
            <ul className="grid grid-cols-3 gap-2">
              {view.photos.map((photo) => (
                <li key={photo.id}>
                  <PhotoSlot ratio="1/1" src={photo.src} alt={photo.alt} />
                </li>
              ))}
            </ul>
          </Stack>
        </Card>
      )}
      {view.design && <DesignFiles title={t.details.design} view={view.design} />}
    </Section>
  );
}

/**
 * Карточка заявки покупателя. Телефон — одна колонка: «Сейчас» → предложения → «Что в заявке»; главное действие
 * (сделка, выбранное предложение, у отменённой — «Отправить заново») — в `ActionDock` последним. Компьютер — `Split`: слева «Сейчас» (действие под ним) и
 * предложения, справа «Что в заявке». Второстепенное действие открытой заявки («Посмотреть мастеров») — тихой кнопкой-ссылкой
 * под списком предложений, а пока их нет — под «Сейчас». Плашки состояния в шапке нет: его называет «Сейчас». Сценарий до
 * оферты (флаг preContractFlows): под «Сейчас» — блоки шага (итог замера, итоговая стоимость, проект), этапы заявки и
 * «Сделка не состоится»; главная кнопка шага — в доке вместо ссылки карточки. `identity` — ФИО и ИИН покупателя: без них
 * согласие на оферту спрашивает их в окне.
 */
export function RequestCardView({ view, device, identity }: { view: CardView; device: Device; identity: BuyerIdentity }) {
  const { now } = view;
  const action = view.repeat ? (
    <RepeatRequest requestId={view.id} />
  ) : (
    now.primary && (
      <ActionDock>
        <ButtonLink href={now.primary.href}>{now.primary.label}</ButtonLink>
      </ActionDock>
    )
  );
  return (
    <Stack gap="section">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <PageTitle
            title={view.title}
            back={{ href: to("/requests"), label: t.back }}
            // «Как это работает» (спека 2026-12-15, §4.4): на телефоне — в строке заголовка; на компьютере — в шапке оболочки.
            trailing={device === "mobile" ? <HowItWorksButton variant="compact" /> : undefined}
            lead={
              view.pre?.sizes ? (
                <span className="flex flex-col items-start gap-2">
                  <span>{t.numberLine(view.number, view.sentOn)}</span>
                  {/* По чьим размерам мастера считают цену (сценарий до оферты, как `SizesBasis` v1). */}
                  <StatusChip tone="neutral">{view.pre.sizes}</StatusChip>
                </span>
              ) : (
                t.numberLine(view.number, view.sentOn)
              )
            }
          />
        </div>
        {view.cancel && <RequestActions requestId={view.id} {...view.cancel} device={device} />}
      </div>
      {view.sent && (
        <SentNotice requestId={view.id} title={view.sent.title} text={view.sent.text} href={view.sent.href} />
      )}
      <Split
        main={
          <Stack gap="section">
            <Stack>
              <NowNext now={{ title: now.title, ...(now.body ? { body: now.body } : {}) }} {...(now.next ? { next: now.next } : {})} />
              {view.datePassed && (
                <Notice tone="warn" title={view.datePassed.title}>
                  <p>{view.datePassed.text}</p>
                </Notice>
              )}
              {!view.offers.shown && <Secondary link={now.secondary} />}
              <Secondary link={now.support} />
              {view.push && <Secondary link={{ label: t.now.push, href: to("/notifications") }} />}
              {/* Сначала главное действие (компьютер — под «Сейчас»), затем второстепенное «Сделка не состоится». */}
              {device === "desktop" && action}
              {device === "desktop" && view.pre && <PreStep pre={view.pre} device={device} identity={identity} />}
              {view.pre && <PreSecondary pre={view.pre} device={device} />}
            </Stack>
            {view.pre && <PreSections pre={view.pre} device={device} />}
            {view.pre && <PreFlow flow={view.pre.flow} />}
            <Offers view={view} />
            <Invitations view={view} />
          </Stack>
        }
        aside={<Details view={view} />}
      />
      {device === "mobile" && action}
      {device === "mobile" && view.pre && <PreStep pre={view.pre} device={device} identity={identity} />}
    </Stack>
  );
}
