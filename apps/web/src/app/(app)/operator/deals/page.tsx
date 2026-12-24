import type { Metadata } from "next";
import { formatDate } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { DealStatus } from "@/generated/prisma/enums";
import { Button, Chips, DataTable, HiddenField, Money, PageTitle, Stack, StatusChip, TextField, TextLink } from "@/kit";
import { DEAL_NUMBER_MAX, dealFilterSchema, listOperatorDeals } from "@/modules/operator";
import { pageHref, requireOperator } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { filterChips } from "../_parts/filters";
import { flatParams, type SearchParams } from "../_parts/search-params";
import { DealSearch } from "./_parts/DealSearch";

const t = ru.app.operatorDeals;
const c = t.list.columns;

export const metadata: Metadata = { title: t.list.metaTitle };

/** Модуль отдаёт не больше этого числа последних сделок (`listOperatorDeals`): дальше — отчёт и журнал аудита. */
const LIST_LIMIT = 200;

const STATUS_FILTER = [{ value: null, label: t.list.statusAll }, ...Object.values(DealStatus).map((value) => ({ value, label: t.list.statuses[value] }))];

/**
 * Все сделки таблицей: сделка (ссылка в карточку) и её стороны, статус с отметками (спор, операции ждут документа банка,
 * «тестовая» — видит только оператор), цена, дата. Новые сверху. В адресе — номер сделки и статус; поиск по имени и
 * телефону — отдельной формой, телом запроса (`DealSearch`): персональные данные в адрес не попадают. Раздел из меню:
 * «Назад» не нужно, главной кнопки нет — действие в строке. При переполнении — строка «Показаны последние 200».
 */
export default async function OperatorDealsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const user = await requireOperator(pageHref("/operator/deals", sp));
  const params = flatParams(sp);
  const byNumber = dealFilterSchema.shape.deal.safeParse(params.deal);
  const byStatus = dealFilterSchema.shape.status.safeParse(params.status);
  const filter = { deal: byNumber.data, status: byStatus.data };
  const filtered = filter.deal !== undefined || filter.status !== undefined;
  const deals = await listOperatorDeals(user, filter);

  return (
    <Stack gap="section">
      <PageTitle title={t.list.title} {...(deals.length >= LIST_LIMIT ? { lead: t.list.capped(LIST_LIMIT) } : {})} />
      <div className="flex min-w-0 flex-col gap-stack-group desktop:grid desktop:grid-cols-2 desktop:items-start desktop:gap-split">
        <form method="get" action={to("/operator/deals")} className="flex items-end gap-3">
          {filter.status && <HiddenField name="status" value={filter.status} />}
          <div className="min-w-0 flex-1">
            <TextField
              label={t.list.number}
              name="deal"
              // Имя и телефон, набранные сюда по ошибке, не должны попасть в адрес страницы: от имени защищает числовое поле, от
              // телефона — `max`, поэтому форму проверяет браузер (без noValidate).
              type="number"
              inputMode="numeric"
              min={1}
              max={DEAL_NUMBER_MAX}
              autoComplete="off"
              defaultValue={params.deal ?? ""}
              {...(byNumber.success ? {} : { error: ru.operator.validation.dealNumber })}
            />
          </div>
          <Button type="submit" variant="secondary">
            {t.list.find}
          </Button>
        </form>
        <DealSearch nameNotSet={ru.operator.nameNotSet} />
      </div>
      <Chips label={t.list.statusLabel} items={filterChips("/operator/deals", { deal: byNumber.success ? sp.deal : undefined, status: sp.status }, "status", STATUS_FILTER)} />
      <DataTable
        caption={t.list.title}
        captionHidden
        rows={deals}
        rowKey={(d) => d.id}
        empty={filtered ? t.list.notFound : t.list.empty}
        columns={[
          {
            key: "deal",
            header: c.deal,
            rowHeader: true,
            width: "wide",
            cell: (d) => (
              <span className="flex flex-col items-start gap-1">
                <TextLink href={to(`/operator/deals/${encodeURIComponent(d.id)}`)}>{t.list.dealShort(d.number, d.title)}</TextLink>
                <span className="text-sub text-muted">{t.list.parties(d.clientName ?? ru.operator.nameNotSet, d.executorName)}</span>
              </span>
            ),
          },
          {
            key: "status",
            header: c.status,
            width: "mid",
            cell: (d) => (
              <span className="flex flex-col items-start gap-1">
                <StatusChip tone="neutral">{d.awaitsBank ? t.settledByDispute : t.dealStatus[d.status]}</StatusChip>
                {d.disputeOpen && <StatusChip tone="danger">{t.list.disputeOpen}</StatusChip>}
                {d.pendingOperations > 0 && <StatusChip tone="warn">{t.list.pending(d.pendingOperations)}</StatusChip>}
                {d.isTest && <StatusChip tone="neutral">{t.testMark}</StatusChip>}
              </span>
            ),
          },
          { key: "price", header: c.price, numeric: true, cell: (d) => <Money tiyn={d.priceTiyn} /> },
          { key: "createdAt", header: c.createdAt, cell: (d) => <span className="whitespace-nowrap">{formatDate(d.createdAt)}</span> },
        ]}
      />
    </Stack>
  );
}
