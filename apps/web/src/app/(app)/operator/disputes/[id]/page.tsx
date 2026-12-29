import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatDateTime } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { operatorNameOf } from "@/modules/identity";
import { getDealView } from "@/modules/deal-core";
import { Card, Disclosure, DisclosureList, KeyValueList, List, ListRow, Money, MoneyPanel, Notice, PageTitle, Section, Split, Stack, StatusChip, TextLink, Timeline } from "@/kit";
import { awaitsBankAfterDispute, getDisputeCard } from "@/modules/operator";
import { getDevice } from "@/platform/device";
import { isAppError } from "@/platform/errors";
import { requireOperator } from "../../../_shell/auth";
import { to } from "../../../_shell/paths";
import { reasonText } from "../../../deals/[id]/dispute/dispute-view";
import { ChatSection, loadChat } from "../../_parts/ChatSection";
import { PhotoRow } from "../../_parts/PhotoRow";
import { disputeMoney, disputeTone, historyTimeline, moneyTimeline, openedLine, workView, type WorkView } from "../dispute-view";
import { RESOLVED_PARAM } from "./preview";
import { ResolveForm } from "./ResolveForm";
import { ResolvedSection } from "./ResolvedSection";

const t = ru.app.operatorDisputes;
const c = t.card;

export const metadata: Metadata = { title: c.metaTitle };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function loadCard(user: Awaited<ReturnType<typeof requireOperator>>, id: string) {
  try {
    return await getDisputeCard(user, id);
  } catch (e) {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  }
}

type Card_ = Awaited<ReturnType<typeof loadCard>>;

/** Позиции: первой — кто открыл спор и что случилось. «Сторона ещё не написала» — только о другой: открывшая уже всё описала. */
function positions(d: Card_) {
  const text = (value: string) => <span className="whitespace-pre-line">{value}</span>;
  const missing = (side: Card_["openedBySide"]) => (side === d.openedBySide ? c.describedAbove : c.noPosition);
  return [
    { label: c.openedBy[d.openedBySide], value: text(d.description) },
    { label: c.clientPosition, value: text(d.clientPosition ?? missing("CLIENT")) },
    { label: c.executorPosition, value: text(d.executorPosition ?? missing("EXECUTOR")) },
  ];
}

/** Решение: открытый спор — форма (код из приложения — по запросу); решённый — итог, сумма мастеру, обоснование, кто и когда. */
function Decision({ d, mobile, justResolved }: { d: Card_; mobile: boolean; justResolved: boolean }) {
  if (d.status === "OPEN") {
    return (
      <Section title={t.decision.title} id="decision">
        {d.aiHintEnabled && (
          <Notice tone="info" title={c.aiHint}>
            {c.aiHintText}
          </Notice>
        )}
        <Card>
          <ResolveForm disputeId={d.id} maxTiyn={d.deal.priceTiyn} buyerTotalTiyn={d.deal.buyerTotalTiyn} mobile={mobile} />
        </Card>
      </Section>
    );
  }
  const r = t.resolved;
  return (
    <ResolvedSection title={r.title} focus={justResolved}>
      <Card padded={false}>
        <KeyValueList
          items={[
            { label: r.outcome, value: d.outcome ? t.disputes.outcomes[d.outcome] : t.none },
            ...(d.masterShareTiyn !== null ? [{ label: r.masterShare, value: <Money tiyn={d.masterShareTiyn} /> }] : []),
            { label: r.rationale, value: <span className="whitespace-pre-line">{d.rationale ?? t.none}</span> },
            ...(d.resolvedAt ? [{ label: r.resolvedAt, value: r.resolvedBy(formatDateTime(d.resolvedAt), d.resolvedBy ? operatorNameOf(d.resolvedBy) : null) }] : []),
          ]}
        />
      </Card>
    </ResolvedSection>
  );
}

/** Фото сдачи, где сдано, и отчёты мастера — чтобы решать спор, не выходя из карточки. Координат и адреса здесь нет. */
function Work({ view }: { view: WorkView }) {
  const w = c.work;
  return (
    <Section title={w.title} id="work">
      <Card>
        {view.ready ? (
          <div className="flex flex-col gap-3">
            <p className="text-body text-ink">{view.ready.line}</p>
            {view.ready.far ? <Notice tone="warn">{view.ready.place}</Notice> : <p className="text-body text-muted">{view.ready.place}</p>}
            {view.ready.photos.length > 0 && <PhotoRow photos={view.ready.photos} />}
          </div>
        ) : (
          <p className="text-body text-muted">{w.notReady}</p>
        )}
      </Card>
      <Card>
        {view.reports.length === 0 ? (
          <p className="text-body text-muted">{w.noReports}</p>
        ) : (
          <ol aria-label={w.reports} className="flex flex-col">
            {view.reports.map((report) => (
              <li key={report.id} className="flex min-w-0 flex-col gap-2 border-b border-line py-3 first:pt-0 last:border-b-0 last:pb-0">
                <p className="text-headline wrap-break-word text-ink">{report.title}</p>
                {report.text && <p className="text-body wrap-break-word whitespace-pre-line text-ink">{report.text}</p>}
                {report.photos.length > 0 && <PhotoRow photos={report.photos} />}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </Section>
  );
}

/** Фото к спору миниатюрами, отдельно каждой стороны (номера — общие, как у контрольных сумм); контрольные суммы — под раскрытием: нужны только для сверки оригинала. */
function Attachments({ items }: { items: Card_["attachments"] }) {
  if (items.length === 0) {
    return (
      <Card>
        <p className="text-body text-muted">{c.noAttachments}</p>
      </Card>
    );
  }
  const photos = items.map((a, i) => ({ id: a.id, src: a.url, alt: c.attachmentAlt(i + 1), by: a.by }));
  const groups = (["CLIENT", "EXECUTOR"] as const).map((by) => ({ by, photos: photos.filter((p) => p.by === by) })).filter((g) => g.photos.length > 0);
  return (
    <>
      {groups.map((g) => (
        <Card key={g.by}>
          <h3 className="mb-3 text-headline text-ink">{c.attachmentsBy[g.by]}</h3>
          <PhotoRow photos={g.photos} />
        </Card>
      ))}
      <DisclosureList label={c.attachmentHashes}>
        <Disclosure title={c.attachmentHashes}>
          {items.map((a, i) => (
            <p key={a.id} className="text-sub wrap-anywhere">
              {c.attachmentHash(i + 1, a.sha256)}
            </p>
          ))}
        </Disclosure>
      </DisclosureList>
    </>
  );
}

/**
 * Карточка спора: что сейчас (статус, причина, этап сделки), позиции сторон (первой — кто открыл спор),
 * фото к спору, решение, «Сдача и ход работ», переписка сторон; рядом — деньги сделки по журналу и стороны; ниже — журнал
 * денег и история сделки (новые сверху). Открытый спор — форма решения с расчётом раздела и кодом из
 * приложения. Единственное главное действие — «Принять решение» (у решённого спора его нет). Несуществующий спор — 404.
 */
export default async function DisputeCardPage({ params, searchParams }: Props) {
  const { id } = await params;
  const justResolved = (await searchParams)[RESOLVED_PARAM] === "1";
  const user = await requireOperator(to(`/operator/disputes/${encodeURIComponent(id)}`));
  const [d, device] = await Promise.all([loadCard(user, id), getDevice()]);
  const { deal } = d;
  const work = await getDealView(user, deal.id);
  const chat = await loadChat(user, work.offerId);
  const masterRejected = d.moneyHistory.filter((m) => m.type === "SPLIT_MASTER").at(-1)?.status === "FAILED";
  const money = disputeMoney(d.money, masterRejected);

  return (
    <Stack gap="section">
      <PageTitle title={c.title(deal.number)} back={{ href: to("/operator/disputes"), label: c.back }} lead={deal.title} />
      <Split
        main={
          <Stack gap="section">
            <Section title={c.now} id="now">
              <Card>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip tone={disputeTone(d.status)}>{t.disputes.status[d.status]}</StatusChip>
                  <StatusChip tone="neutral">{reasonText(d.reason, d.openedBySide)}</StatusChip>
                  <StatusChip tone="neutral">{awaitsBankAfterDispute(deal.status, [d]) ? t.settledAwaitsBank : t.dealStatus[deal.status]}</StatusChip>
                </div>
                <p className="mt-3 text-body text-muted">{openedLine(d.createdAt, d.openedInStatus, deal.status)}</p>
              </Card>
            </Section>
            <Section title={c.positions} id="positions">
              <Card padded={false}>
                <List>
                  {positions(d).map((p) => (
                    <ListRow key={p.label} label={p.label} value={p.value} stacked />
                  ))}
                </List>
              </Card>
            </Section>
            {/* До решения: на телефоне колонка одна, и решать раньше, чем видны фото, нельзя. */}
            <Section title={c.attachments} id="attachments">
              <Attachments items={d.attachments} />
            </Section>
            <Decision d={d} mobile={device === "mobile"} justResolved={justResolved} />
            <Work view={workView(work.ready, work.progressReports)} />
            <ChatSection chat={chat} device={device} />
          </Stack>
        }
        aside={
          <Stack gap="section">
            <Section title={t.money.section} id="money">
              <MoneyPanel tone={money.tone} title={money.title} amount={money.amount} rows={money.rows} device={device} />
            </Section>
            <Section title={c.parties} id="parties">
              <Card padded={false}>
                <List>
                  <ListRow label={c.client} value={operatorNameOf(deal.client) ?? ru.operator.nameNotSet} stacked />
                  <ListRow label={c.executor} value={c.executorValue(deal.executor.publicNumber, deal.executor.legalName)} stacked />
                  <ListRow label={c.price} value={<Money tiyn={deal.priceTiyn} />} stacked />
                  {/* ADR-015: покупатель платит ровно цену; строка — только у старых сделок с защитой сделки 2 %. */}
                  {deal.buyerTotalTiyn !== deal.priceTiyn && <ListRow label={c.paid} value={<Money tiyn={deal.buyerTotalTiyn} />} stacked />}
                  <ListRow label={c.provider} value={c.providers[deal.paymentProvider]} stacked />
                </List>
              </Card>
              <TextLink href={to(`/operator/deals/${encodeURIComponent(deal.id)}`)}>{c.openDeal}</TextLink>
            </Section>
          </Stack>
        }
      />
      <Section title={t.money.history} id="money-history">
        <Card>{d.moneyHistory.length === 0 ? <p className="text-body text-muted">{t.money.historyEmpty}</p> : <Timeline label={t.money.history} items={moneyTimeline(d.moneyHistory)} />}</Card>
      </Section>
      <Section title={c.history} id="history">
        <Card>{d.history.length === 0 ? <p className="text-body text-muted">{c.historyEmpty}</p> : <Timeline label={c.history} items={historyTimeline(d.history)} />}</Card>
      </Section>
    </Stack>
  );
}
