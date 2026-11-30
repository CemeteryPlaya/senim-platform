import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ru } from "@/i18n/ru";
import { Card, Chips, EmptyState, formatMoney, List, ListRow, Money, Narrow, Notice, PageTitle, Section, Stack, StatusChip } from "@/kit";
import { listAwaitingMeasurement, listMyMeasurements } from "@/modules/requests";
import { getDevice } from "@/platform/device";
import { isEnabled } from "@/platform/features";
import { pageHref, requireMaster } from "../../../_shell/auth";
import { to } from "../../../_shell/paths";
import { readForMaster, REGISTER } from "../_parts/approved";
import { GATE_BACK, MasterGate } from "../_parts/MasterGate";
import { measurementsView, type MeasurementRow, type MeasurementsView } from "../_parts/measurements-view";

const t = ru.app.masterMeasurements;

export const metadata: Metadata = { title: t.metaTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Строка выезда — ссылка на заявку: название, статус (только в разделе «без сделки и отменённые»), когда, где, плата. */
function VisitRow({ row }: { row: MeasurementRow }) {
  const meta = [...row.meta, ...(row.feeTiyn !== null ? [t.list.fee(formatMoney(row.feeTiyn))] : [])];
  return (
    <ListRow
      href={row.href}
      label={
        <span className="flex flex-col items-start gap-1">
          <span className="text-headline wrap-break-word text-ink">{row.title}</span>
          {row.status && <StatusChip tone="neutral">{row.status}</StatusChip>}
          {row.finalPriceTiyn !== null && (
            <span className="text-body text-ink">
              <span className="text-sub text-muted">{t.list.finalPrice}: </span>
              <Money tiyn={row.finalPriceTiyn} />
            </span>
          )}
          <span className="text-sub text-muted">{meta.join(" · ")}</span>
        </span>
      }
    />
  );
}

/** Кому назначить выезд: покупатель выбрал предложение — время назначают на экране заявки. */
function Awaiting({ view }: { view: MeasurementsView }) {
  if (view.awaiting.length === 0) return null;
  return (
    <Section title={t.awaiting.title}>
      <Notice tone="warn">{t.awaiting.body}</Notice>
      <Card padded={false}>
        <List>
          {view.awaiting.map((row) => (
            <ListRow key={row.id} href={row.href} label={row.title} detail={[t.awaiting.action, ...(row.address ? [row.address] : [])].join(" · ")} />
          ))}
        </List>
      </Card>
    </Section>
  );
}

function All({ view }: { view: MeasurementsView }) {
  return (
    <Section title={t.list.title}>
      {view.empty === "none" ? (
        <EmptyState title={t.list.empty.title} body={t.list.empty.body} />
      ) : (
        <Stack>
          <Chips label={t.list.chipsLabel} items={view.chips} />
          {view.empty === "filter" ? (
            <p className="text-body text-muted">{t.list.emptyFilter}</p>
          ) : (
            <Card padded={false}>
              <List>
                {view.rows.map((row) => (
                  <VisitRow key={row.id} row={row} />
                ))}
              </List>
            </Card>
          )}
        </Stack>
      )}
    </Section>
  );
}

/**
 * «Замеры» мастера (сценарий «Замер мастером» до оферты): кому назначить выезд, затем выезды разделами-чипами (`?show=`) —
 * предстоящие, выполненные, без сделки и отменённые. Действия (назначить, итоговая цена, «замер без сделки», проект) — на
 * экране заявки, как в v1. Флаг preContractFlows выключен — экрана нет (404). Неодобренный мастер — экран статуса, без
 * профиля — регистрация. «Назад» — главная. Главного действия нет.
 */
export default async function MasterMeasurementsPage({ searchParams }: Props) {
  if (!isEnabled("preContractFlows")) notFound();
  const params = await searchParams;
  const { user, status } = await requireMaster(pageHref("/executor/measurements", params));
  const device = await getDevice();
  const read = await readForMaster(user, status, () => Promise.all([listAwaitingMeasurement(user), listMyMeasurements(user)]));
  if ("gate" in read) {
    if (read.gate === "none") redirect(REGISTER);
    return <MasterGate status={read.gate} title={t.title} device={device} back={GATE_BACK} />;
  }
  const [awaiting, list] = read.data;
  const view = measurementsView(awaiting, list, typeof params.show === "string" ? params.show : undefined);
  return (
    <Stack gap="section">
      <PageTitle title={t.title} back={{ href: to("/"), label: t.back }} />
      <Narrow>
        <Stack gap="section">
          <Awaiting view={view} />
          <All view={view} />
        </Stack>
      </Narrow>
    </Stack>
  );
}
