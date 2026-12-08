import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ru } from "@/i18n/ru";
import { ActionDock, Button, CodeField, EmptyState, PageTitle, Section, Stack } from "@/kit";
import { listSubmerchants, type SubmerchantListItem } from "@/modules/operator";
import { isEnabled } from "@/platform/features";
import { pageHref, requireOperator } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { TableOrCards } from "../_parts/TableOrCards";
import { flatParams, type SearchParams } from "../_parts/search-params";
import { refusalText } from "./refusal";

const t = ru.app.operatorDeals.submerchants;

export const metadata: Metadata = { title: t.metaTitle };

type Props = { searchParams: Promise<SearchParams> };

const FORM = "submerchants-xlsx";

/** Чего не хватает мастеру в реестре: «IBAN, e-mail»; всё есть — прочерк. */
const missingText = (row: SubmerchantListItem) => (row.missing.length === 0 ? t.noValue : row.missing.map((m) => t.missingNames[m]).join(", "));

/**
 * Реестр субмерчантов для платёжного партнёра (ADR-017): мастера, которых партнёр подключает как субмерчантов, — только
 * последние 4 символа ИИН/БИН и IBAN и пометка, чего не хватает (без раскрытия). Одно главное действие — «Скачать реестр
 * (xlsx)» с кодом из приложения: форма уходит обработчику маршрута `xlsx` (POST, файл вложением); ошибка кода — назад
 * сюда с `?error=`, текст — под полем кода. Пустой реестр — обучающий пустой экран со ссылкой на очередь документов
 * мастеров, без формы. Флаг `submerchantRegistry` выключен — 404.
 */
export default async function SubmerchantsPage({ searchParams }: Props) {
  if (!isEnabled("submerchantRegistry")) notFound();
  const sp = await searchParams;
  const user = await requireOperator(pageHref("/operator/submerchants", sp));
  const rows = await listSubmerchants(user);
  const error = refusalText(flatParams(sp));
  const c = t.columns;

  return (
    <Stack gap="section">
      <PageTitle title={t.title} back={{ href: to("/operator"), label: t.back }} lead={t.lead} />
      {rows.length === 0 ? (
        <EmptyState title={t.empty.title} body={t.empty.body} action={{ href: to("/operator/kyc"), label: t.empty.action }} />
      ) : (
        <>
          <p className="text-body text-muted desktop:max-w-measure">{t.hint}</p>
          <Section title={t.list} id="submerchants">
            <TableOrCards
              caption={t.list}
              captionHidden
              rows={rows}
              rowKey={(row) => row.executorId}
              empty={{ title: t.empty.title, body: t.empty.body }}
              columns={[
                { key: "name", header: c.name, rowHeader: true, width: "wide", cell: (row) => row.legalName },
                { key: "form", header: c.form, cell: (row) => row.legalForm },
                { key: "binIin", header: c.binIin, nowrap: true, cell: (row) => t.last4(row.binIinLast4) },
                { key: "iban", header: c.iban, nowrap: true, cell: (row) => (row.ibanLast4 ? t.last4(row.ibanLast4) : t.noValue) },
                { key: "missing", header: c.missing, cell: missingText },
              ]}
            />
          </Section>
          <Section title={t.downloadTitle} id="submerchants-download">
            <p className="text-body text-muted desktop:max-w-measure">{t.downloadLead}</p>
            <form id={FORM} method="post" action={to("/operator/submerchants/xlsx")} noValidate>
              <CodeField label={t.codeLabel} name="code" {...(error ? { error } : {})} />
            </form>
            <p className="text-body text-muted desktop:max-w-measure">{t.nextCode}</p>
          </Section>
          <ActionDock>
            <Button type="submit" form={FORM}>
              {t.download}
            </Button>
          </ActionDock>
        </>
      )}
    </Stack>
  );
}
