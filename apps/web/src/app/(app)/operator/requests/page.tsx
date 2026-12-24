import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { formatDate } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { Button, Chips, DataTable, PageTitle, Stack, StatusChip, TextField, TextLink } from "@/kit";
import { operatorNameOf } from "@/modules/identity";
import { listStaleRequests, staleRequestsSchema } from "@/modules/operator";
import { listAwaitingSiteMeasurer, listRetryCandidates } from "@/modules/requests";
import { isEnabled } from "@/platform/features";
import { requireOperator } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { filterChips } from "../_parts/filters";
import { OfferRetryQueue, SiteMeasurerQueue } from "./_parts/PreContractQueues";
import { hoursOptions } from "./hours";
import { requestNumberOf } from "./request-number";

const t = ru.app.operatorDisputes.requests;
const files = ru.app.operatorDisputes.requestFiles;

export const metadata: Metadata = { title: t.metaTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * Заявки без откликов дольше N часов (по умолчанию сутки): открытые заявки, на которые никто не откликнулся или все отклики
 * отклонены. Фильтр — чипы в адресе (`?hours=`), работает без JavaScript; неверное значение — как по умолчанию. Таблица:
 * заявка (номер — ссылка в её карточку), что сделать и режим, покупатель (телефон ссылкой), когда опубликована, сколько ждёт. Раздел из меню: «Назад» не
 * нужно; главной кнопки нет. Сценарии до оферты (флаг `preContractFlows`): под таблицей — заявки, ждущие замерщика
 * (назначить), и мастера, которым можно разрешить повторное предложение; флаг выключен — этих разделов нет.
 *
 * Форма «Открыть заявку» (GET `?open=<номер>`, без JavaScript) ведёт на страницу заявки `/operator/requests/<номер>`
 * (дизайн-проект: скрыть или вернуть файл); не номер — ошибка у поля, номера нет — 404 той страницы.
 */
export default async function StaleRequestsPage({ searchParams }: Props) {
  const user = await requireOperator(to("/operator/requests"));
  const params = await searchParams;
  const open = typeof params.open === "string" ? params.open : undefined;
  const openNumber = requestNumberOf(open);
  if (openNumber !== null) redirect(to(`/operator/requests/${openNumber}`));
  const raw = params.hours;
  const parsed = staleRequestsSchema.safeParse({ hours: typeof raw === "string" ? raw : undefined });
  const { hours } = parsed.success ? parsed.data : { hours: 24 };
  const preContract = isEnabled("preContractFlows");
  const [rows, site, retries] = await Promise.all([
    listStaleRequests(user, { hours }),
    preContract ? listAwaitingSiteMeasurer(user) : Promise.resolve(null),
    preContract ? listRetryCandidates(user) : Promise.resolve(null),
  ]);
  const c = t.columns;

  return (
    <Stack gap="section">
      <PageTitle title={t.title} lead={t.lead} />
      {/* Побочная форма — в одну строку (поле и «Открыть»), чтобы очередь, ради которой открыли экран, была выше. */}
      <form method="get" action={to("/operator/requests")} noValidate aria-label={files.open.title} className="flex items-end gap-3 desktop:max-w-measure">
        <div className="min-w-0 flex-1">
          <TextField label={files.open.number} name="open" inputMode="numeric" autoComplete="off" defaultValue={open ?? ""} {...(open !== undefined ? { error: files.notFound } : {})} />
        </div>
        <Button type="submit" variant="secondary">
          {files.open.submit}
        </Button>
      </form>
      <Chips label={t.filter} items={filterChips("/operator/requests", { ...params, open: undefined }, "hours", hoursOptions(hours))} />
      <DataTable
        caption={t.tableCaption}
        captionHidden
        rows={rows}
        rowKey={(r) => r.id}
        empty={t.empty}
        columns={[
          { key: "request", header: c.request, rowHeader: true, nowrap: true, cell: (r) => <TextLink href={to(`/operator/requests/${r.number}`)}>{t.request(r.number)}</TextLink> },
          {
            key: "type",
            header: c.type,
            width: "mid",
            cell: (r) => (
              <span className="flex flex-col items-start gap-1">
                <span>{r.furnitureType?.name ?? r.customType}</span>
                <span className="text-sub text-muted">{t.mode[r.mode]}</span>
                {r.segment && <StatusChip tone="neutral">{t.segments[r.segment]}</StatusChip>}
              </span>
            ),
          },
          {
            key: "client",
            header: c.client,
            width: "mid",
            cell: (r) => (
              <span className="flex flex-col items-start">
                <span>{operatorNameOf(r.client) ?? ru.operator.nameNotSet}</span>
                <a href={`tel:${r.client.phone}`} aria-label={t.phoneCall(r.client.phone)} className="inline-flex min-h-control items-center text-ink underline desktop:min-h-control-sm">
                  {r.client.phone}
                </a>
              </span>
            ),
          },
          { key: "published", header: c.published, cell: (r) => <span className="whitespace-nowrap">{formatDate(r.publishedAt)}</span> },
          { key: "waiting", header: c.waiting, numeric: true, cell: (r) => t.hours(r.waitingHours) },
          { key: "declined", header: c.declined, numeric: true, cell: (r) => r.declinedOffers },
        ]}
      />
      {site && <SiteMeasurerQueue queue={site} />}
      {retries && <OfferRetryQueue rows={retries} />}
    </Stack>
  );
}
