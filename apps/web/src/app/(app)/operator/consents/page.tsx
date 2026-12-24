import type { Metadata } from "next";
import { formatDate, formatDateTime } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { DecisionQueue, Notice, PageTitle, QueueCard, Stack, StatusChip, TextLink } from "@/kit";
import { formatPhone, operatorNameOf } from "@/modules/identity";
import { revocationQueue } from "@/modules/operator";
import { getDevice } from "@/platform/device";
import { requireOperator } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { queueOrNull } from "../_parts/queue-or-null";
import { RevocationDecision } from "./_parts/RevocationDecision";

const t = ru.app.operatorQueues.consents;

export const metadata: Metadata = { title: t.metaTitle };

/**
 * Отзывы согласия на обработку ПДн (A.7 P6): открытые заявки, ближний срок первым (порядок identity), поэтому заявки с
 * истёкшим сроком — в начале; над очередью — сколько их, у карточки — пометка «Срок истёк». ФИО и последние 4 цифры ИИН —
 * из identity; телефон ссылкой «позвонить» и незавершённые сделки — из web: отзыв во время сделки сначала обсуждают. Решение — «Отзыв исполнен» или отказ с причиной; срок — 15 рабочих дней.
 */
export default async function ConsentRevocationsPage() {
  const user = await requireOperator(to("/operator/consents"));
  const [queue, device] = await Promise.all([queueOrNull(revocationQueue(user)), getDevice()]);
  const now = new Date();
  const overdue = queue?.filter((item) => item.dueAt < now).length ?? 0;

  return (
    <Stack gap="section">
      <PageTitle title={t.title} lead={t.lead} />
      {queue === null ? (
        <Notice tone="warn" live>
          {t.unavailable}
        </Notice>
      ) : (
        <>
          {overdue > 0 && <Notice tone="warn">{t.overdueNotice(overdue)}</Notice>}
          <DecisionQueue count={queue.length} label={t.queueLabel} empty={t.empty}>
            {queue.map((item) => (
              <QueueCard
                key={item.id}
                title={operatorNameOf(item) ?? t.noName}
                meta={
                  <span className="flex flex-col items-start gap-2">
                    {item.dueAt < now && <StatusChip tone="danger">{t.overdue}</StatusChip>}
                    <span>
                      {[item.iinLast4 ? t.iin(item.iinLast4) : null, t.requested(formatDateTime(item.requestedAt)), t.due(formatDate(item.dueAt))]
                        .filter((part): part is string => part !== null)
                        .join(" · ")}
                    </span>
                  </span>
                }
              >
                {item.phone && (
                  <TextLink href={`tel:${item.phone}`}>
                    <span className="tabular-nums">{formatPhone(item.phone)}</span>
                  </TextLink>
                )}
                {item.openDeals.length === 0 ? (
                  <p className="text-body text-muted">{t.noOpenDeals}</p>
                ) : (
                  <p className="flex flex-wrap items-baseline gap-x-3 text-body text-ink">
                    <span>{t.openDeals}:</span>
                    {item.openDeals.map((deal) => (
                      <TextLink key={deal.id} href={to(`/operator/deals/${encodeURIComponent(deal.id)}`)}>
                        {t.openDeal(deal.number)}
                      </TextLink>
                    ))}
                  </p>
                )}
                <RevocationDecision device={device} revocationId={item.id} name={operatorNameOf(item) ?? t.noName} iinLast4={item.iinLast4} openDeals={item.openDeals.length} />
              </QueueCard>
            ))}
          </DecisionQueue>
        </>
      )}
    </Stack>
  );
}
