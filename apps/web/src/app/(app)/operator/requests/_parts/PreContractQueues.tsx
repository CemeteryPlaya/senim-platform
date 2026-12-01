import { formatDateTime } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { Card, Notice, Section, Stack, StatusChip } from "@/kit";
import type { listAwaitingSiteMeasurer, listRetryCandidates } from "@/modules/requests";
import { AllowRetryForm, AssignMeasurerForm } from "./PreContractForms";

// Очереди сценариев до оферты в разделе «Заявки» оператора (флаг preContractFlows; в v1 — `PreContractSections`): заявки,
// ждущие замерщика, и мастера, которым можно разрешить повторное предложение. Данные читает страница —
// `listAwaitingSiteMeasurer` и `listRetryCandidates` модуля requests (те же вызовы, что в v1). Тексты —
// `ru.requests.pre.operator` (зона оператора).

export type SiteQueue = Awaited<ReturnType<typeof listAwaitingSiteMeasurer>>;
export type RetryQueue = Awaited<ReturnType<typeof listRetryCandidates>>;

const t = ru.requests.pre.operator;

/** Пусто — строка вместо карточек (раздел остаётся: оператор видит, что очередь пуста). */
function Empty({ text }: { text: string }) {
  return <p className="text-body text-muted">{text}</p>;
}

/** Заявки сценария «Замерщик»: назначенный замерщик — плашкой, иначе форма назначения (или «замерщиков нет»). */
export function SiteMeasurerQueue({ queue: { requests, measurers } }: { queue: SiteQueue }) {
  return (
    <Section title={t.siteTitle}>
      <p className="text-body text-muted desktop:max-w-measure">{t.siteLead}</p>
      {requests.length === 0 ? (
        <Empty text={t.siteEmpty} />
      ) : (
        <Stack>
          {requests.map((r) => {
            const title = t.request(r.number, r.title);
            return (
              <Card key={r.id}>
                <Stack>
                  <div className="flex flex-col items-start gap-1">
                    <h3 className="text-headline text-ink">{title}</h3>
                    <p className="text-sub text-muted">{[r.city, ...(r.publishedAt ? [formatDateTime(r.publishedAt)] : [])].join(" · ")}</p>
                  </div>
                  {r.measurer ? (
                    <div className="flex">
                      <StatusChip tone="neutral">{t.assigned(r.measurer)}</StatusChip>
                    </div>
                  ) : measurers.length === 0 ? (
                    <Notice tone="warn">{t.noMeasurers}</Notice>
                  ) : (
                    <AssignMeasurerForm requestId={r.id} measurers={measurers} label={title} />
                  )}
                </Stack>
              </Card>
            );
          })}
        </Stack>
      )}
    </Section>
  );
}

/** Отклонённые мастера открытых заявок (после «замера без сделки» — плашкой): форма разрешения с причиной. */
export function OfferRetryQueue({ rows }: { rows: RetryQueue }) {
  return (
    <Section title={t.retryTitle}>
      <p className="text-body text-muted desktop:max-w-measure">{t.retryLead}</p>
      {rows.length === 0 ? (
        <Empty text={t.retryEmpty} />
      ) : (
        <Stack>
          {rows.map((r) => {
            const title = t.request(r.requestNumber, r.requestTitle);
            return (
              <Card key={r.offerId}>
                <Stack>
                  <div className="flex flex-col items-start gap-1">
                    <h3 className="text-headline text-ink">{title}</h3>
                    <p className="text-sub text-muted">{ru.common.executorLabel(r.executorNumber)}</p>
                    {r.afterNoDeal && <StatusChip tone="warn">{ru.requests.measurementStatus.NO_DEAL}</StatusChip>}
                  </div>
                  <AllowRetryForm requestId={r.requestId} executorId={r.executorId} label={title} />
                </Stack>
              </Card>
            );
          })}
        </Stack>
      )}
    </Section>
  );
}
