import { ChevronDown, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { brand } from "@/config/brand";
import { ru } from "@/i18n/ru";
import {
  ActionDock,
  ButtonLink,
  Card,
  cn,
  ContactActions,
  CopyButton,
  Explain,
  HelpBlock,
  List,
  ListItem,
  ListRow,
  MapLink,
  MoneyPanel,
  Notice,
  NowNext,
  PageTitle,
  PhotoGallery,
  Progress,
  Section,
  Split,
  Stack,
  StatusChip,
  Steps,
  TextLink,
  Timeline,
} from "@/kit";
import type { PartyContacts } from "@/modules/companies";
import type { Device } from "@/platform/device";
import { HowItWorksButton } from "../../../_guides/HowItWorksButton";
import { to } from "../../../_shell/paths";
import type { DealSide } from "../../../_shell/side";
import type { DealSubject } from "@/modules/documents";
import type { DealCover } from "../../../_parts/deal-cover";
import { DealCoverCaption, DealCoverPhoto } from "../../../_parts/DealCoverPhoto";
import type { DesignView } from "../../../_parts/design-files";
import { DesignFiles } from "../../../_parts/DesignFiles";
import type { DealStepsView, DealTone } from "../../../_parts/deal-summary";
import type { DeliveryView, DocumentRow, HistoryItem, MoneyView, NowView, OrderRow, PortfolioStepView, ReportView } from "./deal-card";
import type { FlowView } from "./flow-view";
import { dealHelpItems } from "../../_parts/help-items";
import { DealActions } from "./DealActions";
import { OrderedItems } from "./OrderedItems";

const t = ru.app.deal.card;
const tm = ru.app.masterDeal.card;

/** Всё, что нужно показать, готовым: страница читает модули, вид ничего не читает и не считает. */
export type CardView = {
  id: string;
  /** Чьими глазами: покупатель или мастер (`partyDeal`) — от неё подписи блоков денег, другой стороны и отзыва. */
  side: DealSide;
  title: string;
  lead: string;
  /** Номер сделки; копируется как «Сделка №6». Без него кнопки «Скопировать» нет. */
  number?: number;
  /**
   * Плашка статуса — только у оконченной сделки (завершена, отменена, возврат): у идущей текущий шаг называют «Сейчас» и
   * капсула шага на фото; `null` — плашки нет.
   */
  chip: { text: string; tone: DealTone } | null;
  /** Мебель принята: «Помощь» отвечает, что делать с поломкой, а не как открыть спор. */
  accepted?: boolean;
  now: NowView;
  steps: DealStepsView;
  /**
   * Обложка (`cardCover`) — первое фото сдачи, а до неё — последнего отчёта; `null` — фото нет, карточка без обложки. По
   * нажатию — снимки сдачи или этого отчёта на весь экран; в своём разделе обложка второй раз не показывается.
   */
  cover: DealCover | null;
  /**
   * Блок денег карточки (`place: "card"`); `historyHref` — `null`, пока в журнале нет операций (история денег пуста). Весь
   * блок — `null`, когда сделку отменили до оплаты (`neverPaid`): платить уже нечего.
   */
  money: (MoneyView & { historyHref: string | null }) | null;
  /** «Заказ»: 2–3 строки (`orderRows`) — все видны сразу. */
  order: OrderRow[];
  /** «Что заказано» под «Заказом» — обеим сторонам. */
  ordered?: DealSubject | null;
  /** Снимки помещения из заявки — под «Что заказано». */
  roomPhotos?: readonly { id: string; src: string }[];
  /** Свой дизайн-проект покупателя из заявки — обеим сторонам, под «Заказом» (без скрытых оператором); нет файлов — нет. */
  design?: DesignView | null;
  /** Документы; пустой список — «появятся здесь», `null` — раздела нет (сделку отменили до оферты: не появятся). */
  documents: DocumentRow[] | null;
  /**
   * Другая сторона: мастеру — покупатель, покупателю — мастер; контакты — после оферты (сделка окончена без неё — `ended`: не
   * откроются, строки о них нет). `unpaid` — заказ ещё не оплачен: под контактами — платить только через сделку. `buyerName` — мастеру после оферты;
   * покупателю имени здесь нет: имя мастера — под заголовком экрана.
   */
  party: { contacts: PartyContacts | null; chatHref: string; buyerName?: string | null; ended?: boolean; unpaid?: boolean };
  /** «Ход работ» мастера: отчёты и ссылка «Добавить отчёт» (`null` — не добавить); у покупателя блока нет (`null`). */
  reports: { items: ReportView[]; addHref: string | null } | null;
  /** «Сдача работы»: фото результата и место сдачи (`deliveryView`) — обеим сторонам; не сдано — нет. */
  delivery?: DeliveryView | null;
  /** «История»: показывается с двух событий (одно «Сделка создана» ничего не сообщает). */
  history: { items: HistoryItem[]; more: boolean; allHref: string };
  /** Оставленный отзыв строками; `null` — отзыва нет. */
  review: { label: string; value: string; stacked: boolean }[] | null;
  /** Покупателю оконченной сделки с офертой, когда он уже выбирал (после отзыва): строка выбора показа в профиле мастера; иначе нет. */
  showcase?: { text: string; href: string } | null;
  actions: { cancelText: string | null; disputeHref: string | null };
  /** Этапы заявки сценария до оферты (флаг preContractFlows, только пока оферта не исполняется); нет — блока нет. */
  flow?: FlowView | null;
  /**
   * Завершённая выплатой сделка при флаге dealPortfolio: мастеру — «Фото в портфолио» (`portfolioStep`), покупателю без
   * выбора показа — вход на выбор (`buyerPortfolioStep`); иначе блока нет.
   */
  portfolio?: PortfolioStepView | null;
};

/**
 * Раскрытие по нажатию (нативный `<details>`: клавиатура и диктор без скриптов). Подпись — как у `TextLink`; раскрытое
 * содержимое встаёт на место подписи.
 */
function More({ label, children, className, summaryClassName }: { label: string; children: ReactNode; className?: string; summaryClassName?: string }) {
  return (
    <details className={cn("group", className)}>
      <summary
        className={cn(
          "flex min-h-control w-fit cursor-pointer list-none items-center gap-1 text-body font-medium text-ink hover:underline group-open:hidden",
          summaryClassName,
        )}
      >
        {label}
        <ChevronDown aria-hidden className="size-4 shrink-0" />
      </summary>
      {children}
    </details>
  );
}

/** Сделка идёт: шкала шагов есть и не все шаги пройдены. Остановленная (спор, отмена, возврат) и завершённая — нет. */
const running = (steps: DealStepsView): steps is Extract<DealStepsView, { kind: "steps" }> => steps.kind === "steps" && steps.done < steps.total;

/**
 * Ход сделки — только у идущей сделки (у остановленной и завершённой о состоянии говорят «Сейчас» и деньги). Компьютер —
 * полная шкала. Телефон — компактно: «Шаг N из 6» с полосой, полная шкала — по нажатию; подписи шага нет, когда она уже на
 * обложке (`captionOnCover`). Пройденные этапы видны без нажатия: на компьютере — галочки шкалы, на телефоне — заполненные
 * деления полосы. Карточка — цель подсказки «Путь сделки» (`deal-path`).
 */
function Progression({ steps, device, captionOnCover = false }: { steps: DealStepsView; device: Device; captionOnCover?: boolean }) {
  const label = t.steps.section;
  if (!running(steps)) return null;
  return (
    <Section title={label}>
      <div data-guide="deal-path" className="rounded-card">
        <Card>
          {device === "desktop" ? (
            <Steps label={label} items={steps.items} />
          ) : (
            <Stack gap="tight">
              {!captionOnCover && <p className="text-body text-ink">{steps.caption}</p>}
              <Progress value={steps.done} max={steps.total} label={label} segmented />
              <More label={t.steps.all}>
                <div className="pt-3">
                  <Steps label={label} items={steps.items} />
                </div>
              </More>
            </Stack>
          )}
        </Card>
      </div>
    </Section>
  );
}

/** Этапы заявки сценария до оферты (как `FlowSteps` v1): сценарий строкой и шкала шагов, текущий выделен. */
function Flow({ flow }: { flow: FlowView }) {
  return (
    <Section title={flow.title}>
      <Card>
        <Stack>
          <p className="text-body text-ink">{flow.caption}</p>
          <Steps label={flow.title} items={flow.items} />
        </Stack>
      </Card>
    </Section>
  );
}

/**
 * Деньги: одна сумма крупно; пояснение «Что это?» — у строки (гарантия мастеру) или в конце примечания (покупателю). Заголовок
 * раздела — только для диктора: зелёный блок с суммой сам себя называет, а на компьютере встаёт вровень с левой колонкой.
 * «История денег» — с первой операции в журнале.
 */
function Money({ money: m, side, device }: { money: NonNullable<CardView["money"]>; side: DealSide; device: Device }) {
  const label = side === "EXECUTOR" ? tm.money.explain.label : t.money.explain.label;
  const explain = m.explain && { label, title: m.explain.title, body: <p>{m.explain.body}</p> };
  const atRow = m.rows.some((row) => row.explain);
  // Блок денег — цель подсказки «Где ваши деньги» (`deal-money`); скругление — для «окна» подсказки по краю панели.
  return (
    <section aria-labelledby="deal-money" data-guide="deal-money" className="flex min-w-0 flex-col gap-stack-group rounded-card">
      <h2 id="deal-money" className="sr-only">
        {t.money.section}
      </h2>
      <MoneyPanel
        tone={m.tone}
        title={m.title}
        amount={m.amount}
        rows={m.rows.map(({ explain: here, ...row }) => (here && explain ? { ...row, explain } : row))}
        {...(m.note ? { note: m.note } : {})}
        {...(explain && !atRow ? { noteExplain: explain } : {})}
        {...(m.historyHref ? { action: { label: t.money.history, href: m.historyHref } } : {})}
        device={device}
      />
    </section>
  );
}

/** Ширина обложки: на компьютере — основная колонка `Split`, на телефоне — экран. */
const COVER_SIZES = "(min-width: 64rem) 720px, 100vw";

/** Снимки раздела, чьё первое фото — обложка: «Сдача работы» или отчёт (`from` — его id). */
type CoverSource = { from: string; title: string; time: string; photos: ReportView["photos"] };

function coverSource(view: CardView): CoverSource | null {
  const src = view.cover?.src;
  if (!src) return null;
  if (view.delivery?.photos[0]?.src === src) return { from: "delivery", title: t.delivery.section, time: view.delivery.time, photos: view.delivery.photos };
  const report = view.reports?.items.find((item) => item.photos[0]?.src === src);
  return report ? { from: report.id, title: report.title, time: report.time, photos: report.photos } : null;
}

const photoCaption = (of: { title: string; time: string }) => [of.title, of.time].filter(Boolean).join(" · ");

/**
 * Обложка карточки: фото сдачи или последнего отчёта; на нём шаг идущей сделки капсулой (остановленная и завершённая — без
 * капсулы). По нажатию — снимки того же раздела на весь экран (листаются).
 */
function Cover({ cover, steps, source }: { cover: DealCover; steps: DealStepsView; source: CoverSource | null }) {
  const caption = running(steps) ? steps.caption : null;
  if (!source) return <DealCoverPhoto cover={cover} caption={caption} sizes={COVER_SIZES} className="rounded-card" />;
  return (
    <PhotoGallery
      layout="cover"
      label={source.title}
      sizes={COVER_SIZES}
      photos={source.photos.map((photo) => ({ src: photo.src, alt: photo.alt, caption: photoCaption(source) }))}
      overlay={caption ? <DealCoverCaption caption={caption} /> : null}
    />
  );
}

function OrderRows({ rows }: { rows: CardView["order"] }) {
  return (
    <List>
      {rows.map((row) => (
        <ListRow
          key={row.label}
          label={row.label}
          value={
            row.map || row.link ? (
              <span className="flex flex-col items-start">
                <span>{row.value}</span>
                {row.map && <MapLink point={row.map.point} address={row.map.address} />}
                {row.link && <TextLink href={row.link.href}>{row.link.label}</TextLink>}
              </span>
            ) : (
              row.value
            )
          }
          stacked
        />
      ))}
    </List>
  );
}

/** «Заказ»: 2–3 строки условий — все сразу на телефоне и компьютере. Под ними — дизайн-проект покупателя. */
function Order({ view }: { view: CardView }) {
  return (
    <Section title={t.order.section}>
      <Card padded={false}>
        <OrderRows rows={view.order} />
      </Card>
      {view.design && <DesignFiles title={t.design.title} view={view.design} />}
    </Section>
  );
}

/**
 * Документ — строка-ссылка на PDF в новой вкладке (обработчик `/api/documents/<id>/pdf`): обычная ссылка, без перехода
 * роутера. Справа — только значок ↗ («Открыть оферту» и «в новой вкладке» — для диктора); статус подписи — у документов,
 * которые подписываются.
 */
function Documents({ view }: { view: CardView }) {
  const d = t.documents;
  if (view.documents === null) return null;
  return (
    <Section title={d.section}>
      {view.documents.length === 0 ? (
        <Card>
          <p className="text-body text-muted">{d.empty}</p>
        </Card>
      ) : (
        <Card padded={false}>
          <List>
            {view.documents.map((doc) => (
              <ListItem key={doc.id}>
                <a
                  href={doc.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-control w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-card py-3 text-body no-underline transition-colors duration-100 hover:bg-canvas active:bg-line"
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="text-ink wrap-break-word">{doc.name}</span>
                    {doc.status && <span className="text-sub text-muted">{doc.status}</span>}
                  </span>
                  <span className="ml-auto flex shrink-0 items-center">
                    <span className="sr-only">
                      {doc.open} ({ru.app.kit.externalHint})
                    </span>
                    <ExternalLink aria-hidden className="size-5 shrink-0 text-muted" />
                  </span>
                </a>
              </ListItem>
            ))}
          </List>
        </Card>
      )}
    </Section>
  );
}

/**
 * Другая сторона: покупателю — мастер (его имя — под заголовком экрана), мастеру — покупатель с именем.
 * Контакты — только после оферты (`dealContacts`), до неё — строка с пояснением.
 */
function Party({ view, device }: { view: CardView; device: Device }) {
  const m = view.side === "EXECUTOR" ? tm.buyer : t.master;
  const { contacts, buyerName, ended, unpaid } = view.party;
  const write = <TextLink href={view.party.chatHref}>{m.write}</TextLink>;
  if (!contacts && ended) return <Section title={m.section}>{write}</Section>;
  return (
    <Section title={m.section}>
      <Card padded={false}>
        <List>
          {buyerName ? <ListRow label={tm.buyer.name} value={buyerName} /> : null}
          {contacts ? (
            <>
              <ListRow label={m.phone} value={contacts.phoneDisplay} />
              <ListItem>
                <ContactActions phone={contacts.phone} phoneDisplay={contacts.phoneDisplay} />
              </ListItem>
              {contacts.instagram && (
                <ListRow label={m.instagram} value={contacts.instagram} href={`https://www.instagram.com/${encodeURIComponent(contacts.instagram)}/`} />
              )}
            </>
          ) : (
            <ListItem>
              <div className="flex flex-wrap items-baseline gap-x-2 px-card py-3 text-body text-muted">
                <span>{m.hidden}</span>
                <Explain label={m.explain.label} title={m.explain.title} device={device}>
                  <p>{m.explain.body}</p>
                </Explain>
              </div>
            </ListItem>
          )}
        </List>
      </Card>
      {contacts && unpaid && <p className="text-body text-ink">{m.payHere}</p>}
      {write}
    </Section>
  );
}

/**
 * «Ход работ»: отчёты мастера свежими сверху (название, время, текст, лента фото 4 : 3 — по нажатию снимок открывается на весь
 * экран, листается) — обеим сторонам; мастеру ещё ссылка на экран нового отчёта и пустое состояние (покупателю пустой блок
 * не показывается). Фото обложки (`coverId` — её отчёт) в ленте второй раз не показывается: оно уже вверху экрана. У мастера
 * раздел — цель подсказки «Покажите ход работ» (`work-report`, сценарий master-deal).
 */
function Reports({ reports, coverId, master }: { reports: NonNullable<CardView["reports"]>; coverId: string | null; master: boolean }) {
  const r = tm.reports;
  return (
    <div data-guide={master ? "work-report" : undefined} className="min-w-0">
      <Section title={t.reports.section}>
        {reports.items.length === 0 ? (
          <Card>
            <p className="text-body text-muted">{r.empty}</p>
          </Card>
        ) : (
          <Card padded={false}>
            <List>
              {reports.items.map((report) => {
                const photos = report.id === coverId ? report.photos.slice(1) : report.photos;
                return (
                  <ListItem key={report.id}>
                    <div className="flex flex-col gap-2 px-card py-3">
                      <h3 className="text-headline text-ink wrap-break-word">{report.title}</h3>
                      <p className="text-sub text-muted">{report.time}</p>
                      {report.text && <p className="text-body whitespace-pre-line text-ink wrap-break-word">{report.text}</p>}
                      {photos.length > 0 && (
                        <PhotoGallery
                          layout="strip"
                          label={report.title}
                          photos={photos.map((photo) => ({ src: photo.src, alt: photo.alt, caption: photoCaption(report) }))}
                        />
                      )}
                    </div>
                  </ListItem>
                );
              })}
            </List>
          </Card>
        )}
        {reports.addHref && <TextLink href={reports.addHref}>{r.add}</TextLink>}
      </Section>
    </div>
  );
}

/**
 * «Сдача работы»: когда сдано, где (в радиусе от адреса заказа или дальше — тогда предупреждение) и фото результата лентой
 * 4 : 3 (по нажатию — на весь экран). Покупатель видит, что сдано, до подписи акта. Фото на обложке (`onCover`) в ленте
 * второй раз не показывается.
 */
function Delivery({ delivery, onCover }: { delivery: DeliveryView; onCover: boolean }) {
  const d = t.delivery;
  const photos = onCover ? delivery.photos.slice(1) : delivery.photos;
  return (
    <Section title={d.section} id="delivery">
      <Card>
        <div className="flex flex-col gap-3">
          <p className="text-sub text-muted">{delivery.time}</p>
          {delivery.far ? <Notice tone="warn">{delivery.place}</Notice> : <p className="text-body text-ink">{delivery.place}</p>}
          {photos.length > 0 && (
            <PhotoGallery
              layout="strip"
              label={d.photosLabel}
              photos={photos.map((photo) => ({ src: photo.src, alt: photo.alt, caption: photoCaption({ title: d.section, time: delivery.time }) }))}
            />
          )}
        </div>
      </Card>
    </Section>
  );
}

function Review({ rows, side }: { rows: NonNullable<CardView["review"]>; side: DealSide }) {
  return (
    <Section title={side === "EXECUTOR" ? tm.review.section : t.review.section}>
      <Card padded={false}>
        <List>
          {rows.map((row) => (
            <ListRow key={row.label} label={row.label} value={row.value} stacked={row.stacked} />
          ))}
        </List>
      </Card>
    </Section>
  );
}

/** «Показ в профиле мастера: …» одной строкой и ссылка «Изменить». */
function ShowcaseRow({ showcase }: { showcase: NonNullable<CardView["showcase"]> }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-body text-ink">
      <span>{showcase.text}</span>
      <TextLink href={showcase.href}>{ru.app.deal.showcase.change}</TextLink>
    </p>
  );
}

/**
 * «Фото в портфолио» завершённой сделки (блок v1 `DealPortfolioPanel`). Мастеру: пояснение, разрешил ли покупатель показ, и
 * ссылка «Добавить в портфолио» (второстепенная, как в v1); работа уже есть — ссылка «Открыть работу». Покупателю без
 * выбора показа: пояснение и «Выбрать, что показать» — главное действие экрана, только когда у «Сейчас» своего нет (на
 * компьютере внутри карточки, на телефоне — в доке в конце экрана, `action` сюда не передаётся); иначе — ссылкой.
 */
function Portfolio({ step, action }: { step: PortfolioStepView; action: ReactNode }) {
  return (
    <Section title={step.title}>
      <Card>
        <Stack gap="tight">
          {step.body && <p className="text-body text-ink">{step.body}</p>}
          {step.consent && <p className="text-sub text-muted">{step.consent}</p>}
          {step.note && <p className="text-sub text-muted">{step.note}</p>}
          {step.open && <TextLink href={step.open.href}>{step.open.label}</TextLink>}
          {action && <div className="pt-2">{action}</div>}
        </Stack>
      </Card>
    </Section>
  );
}

function History({ view }: { view: CardView }) {
  const h = t.history;
  // Одно событие («Сделка создана») ничего не сообщает — раздел появляется со второго.
  if (view.history.items.length < 2 && !view.history.more) return null;
  return (
    <Section title={h.section} id="history">
      <Card>
        <Timeline label={h.label} items={view.history.items} />
      </Card>
      {view.history.more && <TextLink href={view.history.allHref}>{h.all}</TextLink>}
    </Section>
  );
}

function Help({ side, accepted }: { side: DealSide; accepted: boolean }) {
  return (
    <HelpBlock
      items={dealHelpItems(side, accepted)}
      supportEmail={brand.support.email}
    />
  );
}

/**
 * Карточка сделки стороны (покупатель или мастер — `view.side`). Телефон — одна колонка в порядке важности: «Сейчас»,
 * деньги, ход (компактно), ход работ, заказ, документы, другая сторона, история, помощь; главное действие шага —
 * в `ActionDock` последним. Есть фото отчёта — фото-герой: обложка сразу под заголовком, под ней сумма, затем «Сейчас»,
 * ход работ и ход сделки. Компьютер — `Split`: слева процесс (обложка, «Сейчас» с действием внутри, ход, ход работ,
 * документы, другая сторона, история), справа деньги, заказ и помощь. Второстепенное — меню «Действия» («…» в строке
 * заголовка). Завершённой сделке без шага карточка «Сейчас» не нужна: о ней говорят плашка и сумма;
 * нужна, пока у покупателя действует гарантия мастера, — там её срок и ссылка в чат.
 */
export function DealCardView({ view, device }: { view: CardView; device: Device }) {
  const { now } = view;
  const showNow = now.kind !== "done" || now.link !== null;
  const primary = now.primary && <ButtonLink href={now.primary.href}>{now.primary.label}</ButtonLink>;
  // Действие блока «Фото в портфолио»: у покупателя — главное, только когда у «Сейчас» своего нет; у мастера (как в v1) и
  // при своём действии «Сейчас» — ссылкой в блоке.
  const add = view.portfolio?.add ?? null;
  const addPrimary = !primary && add && view.portfolio?.lead ? <ButtonLink href={add.href}>{add.label}</ButtonLink> : null;
  const addInCard = add && (!addPrimary ? <TextLink href={add.href}>{add.label}</TextLink> : device === "desktop" ? <ActionDock>{addPrimary}</ActionDock> : null);
  const portfolio = view.portfolio && <Portfolio step={view.portfolio} action={addInCard} />;
  const link = now.link && (
    <TextLink href={now.link.href} external={now.link.external === true}>
      {now.link.label}
    </TextLink>
  );
  const nowBlock: ReactNode = showNow && (
    <Stack>
      {/* Компьютер: главное действие внутри карточки «Сейчас» (разбор 3.6); телефон — в доке в конце экрана. Карточка — цель
          подсказки «Что происходит сейчас» (`deal-now`). */}
      <div data-guide="deal-now" className="rounded-card">
        <NowNext
          now={{ title: now.title, ...(now.body ? { body: now.body } : {}) }}
          {...(now.next ? { next: now.next } : {})}
          action={device === "desktop" && primary ? <ActionDock>{primary}</ActionDock> : null}
        />
      </div>
      {link}
    </Stack>
  );
  const hasActions = view.actions.cancelText !== null || view.actions.disputeHref !== null;
  // «Как это работает» (спека 2026-12-15, §4.4) — на телефоне в строке заголовка рядом с «…»; без подсказок у человека
  // кнопка ничего не рисует. На компьютере она в шапке оболочки.
  const how = device === "mobile" ? <HowItWorksButton variant="compact" /> : null;
  // «…» — в строке заголовка справа от названия (разбор 3.7), без стекла: строка заголовка в покое не плавает.
  const header = (
    <PageTitle
      title={view.title}
      back={{ href: to("/deals"), label: t.back }}
      trailing={
        (how || hasActions) && (
          <>
            {how}
            {hasActions && <DealActions dealId={view.id} cancelText={view.actions.cancelText} disputeHref={view.actions.disputeHref} device={device} />}
          </>
        )
      }
      lead={
        <span className="flex flex-col items-start gap-2">
          <span className="flex items-center gap-1">
            <span>{view.lead}</span>
            {view.number !== undefined && <CopyButton value={tm.lead(view.number)} label={t.copyNumber} />}
          </span>
          {view.chip && <StatusChip tone={view.chip.tone}>{view.chip.text}</StatusChip>}
        </span>
      }
    />
  );
  const source = coverSource(view);
  const cover = view.cover && <Cover cover={view.cover} steps={view.steps} source={source} />;
  const reports = view.reports && <Reports reports={view.reports} coverId={source?.from ?? null} master={view.side === "EXECUTOR"} />;
  const delivery = view.delivery && <Delivery delivery={view.delivery} onCover={source?.from === "delivery"} />;
  const money = view.money && <Money money={view.money} side={view.side} device={device} />;
  const order = (
    <>
      <Order view={view} />
      {view.ordered && <OrderedItems subject={view.ordered} photos={view.roomPhotos ?? []} chatHref={view.party.chatHref} />}
    </>
  );
  const flow = view.flow && <Flow flow={view.flow} />;

  if (device === "desktop") {
    return (
      <Stack gap="section">
        {header}
        <Split
          main={
            <Stack gap="section">
              {cover}
              {nowBlock}
              {portfolio}
              <Progression steps={view.steps} device={device} />
              {flow}
              {delivery}
              {reports}
              <Documents view={view} />
              <Party view={view} device={device} />
              {view.review && <Review rows={view.review} side={view.side} />}
              {view.showcase && <ShowcaseRow showcase={view.showcase} />}
              <History view={view} />
            </Stack>
          }
          aside={
            <Stack gap="section">
              {money}
              {order}
              <Help side={view.side} accepted={view.accepted ?? false} />
            </Stack>
          }
        />
      </Stack>
    );
  }

  return (
    <Stack gap="section">
      {header}
      {cover ? (
        // Фото-герой (разбор 3.1): обложка сразу под заголовком, сумма — сразу под обложкой, «Ход работ» лентой — до хода
        // сделки и «Заказа».
        <>
          <Stack>
            {cover}
            {money}
          </Stack>
          {nowBlock}
          {portfolio}
          {delivery}
          {reports}
          <Progression steps={view.steps} device={device} captionOnCover />
        </>
      ) : (
        <>
          {nowBlock}
          {money}
          {portfolio}
          <Progression steps={view.steps} device={device} />
          {delivery}
          {reports}
        </>
      )}
      {flow}
      {order}
      <Documents view={view} />
      <Party view={view} device={device} />
      {view.review && <Review rows={view.review} side={view.side} />}
      {view.showcase && <ShowcaseRow showcase={view.showcase} />}
      <History view={view} />
      <Help side={view.side} accepted={view.accepted ?? false} />
      {(primary || addPrimary) && <ActionDock>{primary || addPrimary}</ActionDock>}
    </Stack>
  );
}
