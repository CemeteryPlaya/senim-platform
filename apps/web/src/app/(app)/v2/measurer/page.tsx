import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ru } from "@/i18n/ru";
import { Card, Chips, EmptyState, List, ListRow, Narrow, PageTitle, Stack } from "@/kit";
import { listMySiteMeasurements } from "@/modules/requests";
import { isEnabled } from "@/platform/features";
import { pageHref, requireV2User } from "../../_shell/auth";
import { siteVisitsView, type SiteVisitRow } from "./_parts/measurer-view";

const t = ru.app.measurer.list;

export const metadata: Metadata = { title: t.metaTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Строка замера — ссылка на экран замера: заявка заголовком строки, под ней место и время. */
function VisitRow({ row }: { row: SiteVisitRow }) {
  return <ListRow href={row.href} label={row.title} detail={row.meta.join(" · ")} />;
}

/**
 * «Мои замеры» замерщика (роль MEASURER, сценарий «Замерщик» до оферты): разделы «Назначены / Выполнены» чипами в адресе
 * (`?show=`), замеры строками; действие — на экране замера. Это дом замерщика при флаге preContractFlows (вкладка «Замеры»),
 * поэтому «Назад» нет. Флаг выключен — экрана нет (404), дом замерщика — «Профиль» (`homeFor`). Пусто — обучающий экран без
 * действия: замер назначает оператор.
 */
export default async function MeasurerPage({ searchParams }: Props) {
  if (!isEnabled("preContractFlows")) notFound();
  const params = await searchParams;
  const user = await requireV2User(pageHref("/measurer", params), "MEASURER");
  const view = siteVisitsView(await listMySiteMeasurements(user), typeof params.show === "string" ? params.show : undefined);
  return (
    <Stack gap="section">
      <PageTitle title={t.title} />
      {view.empty === "none" ? (
        <EmptyState title={t.empty.title} body={t.empty.body} />
      ) : (
        <Narrow>
          <Stack>
            <Chips label={t.chipsLabel} items={view.chips} />
            {view.empty === "filter" ? (
              <p className="text-body text-muted">{t.emptyFilter}</p>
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
        </Narrow>
      )}
    </Stack>
  );
}
