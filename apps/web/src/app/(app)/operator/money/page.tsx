import type { Metadata } from "next";
import { formatDateTime, formatTiyn } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { astanaDate } from "@/platform/astana";
import { DecisionQueue, Money, PageTitle, QueueCard, Section, Stack, TextLink } from "@/kit";
import { listFailedMoney, listMoneyQueue, type MoneyQueueItem } from "@/modules/operator";
import { getDevice } from "@/platform/device";
import { requireOperator } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { OperationDecision, RetryForm } from "./_parts/OperationDecision";
import type { Operation } from "./_parts/operation";

const q = ru.app.operatorQueues;
const t = q.money;

export const metadata: Metadata = { title: t.metaTitle };

type FactsProps = { amountTiyn: bigint; dealId: string; dealNumber: number; dealTitle: string; /** Стороны и счёт — строками под сделкой. */ people?: readonly string[] };

/** Сумма операции, ссылка на сделку и люди — над формой решения: что подтверждаем, кому и где посмотреть подробности. */
function OperationFacts({ amountTiyn, dealId, dealNumber, dealTitle, people = [] }: FactsProps) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-title-2 text-ink">
        <Money tiyn={amountTiyn} large />
      </p>
      <TextLink href={to(`/operator/deals/${encodeURIComponent(dealId)}`)}>{t.deal(dealNumber, dealTitle)}</TextLink>
      {people.map((line) => (
        <p key={line} className="text-body wrap-break-word text-ink">
          {line}
        </p>
      ))}
    </div>
  );
}

/** Что передаётся в решение: имена и последние знаки счёта — для окна подтверждения; полного IBAN на экране нет. */
const operationOf = (op: MoneyQueueItem): Operation => ({
  id: op.id,
  type: op.type,
  amountTiyn: op.amountTiyn,
  dealNumber: op.dealNumber,
  clientName: op.clientName ?? ru.operator.nameNotSet,
  executorName: op.executorName,
  account: op.payoutIbanLast4 ? t.payoutIban(q.masked(op.payoutIbanLast4)) : t.payoutIbanMissing,
});

/**
 * Деньги в банке (ТЗ п. 10): операции провайдера manual ждут документа банка — старые сверху. Каждая карточка: что за
 * операция, сумма, сделка, стороны (у выплаты — последние 4 знака счёта мастера), сколько ждёт. Часть выплаты, распоряжение
 * по которой банк ещё не принял, — без формы, с пояснением; решение — подтверждение с номером, датой и сканом документа или «Банк отклонил
 * операцию» с причиной. Ниже — отклонённые банком операции с повтором. Все решения — со свежим кодом из приложения
 * (протокол кода в форме). Карточки равноправны: главной кнопки нет. Очередь держит фокус (`DecisionQueue`), итог — тостом.
 */
export default async function MoneyQueuePage() {
  const user = await requireOperator(to("/operator/money"));
  const [queue, failed, device] = await Promise.all([listMoneyQueue(user), listFailedMoney(user), getDevice()]);
  const today = astanaDate(new Date());

  return (
    <Stack gap="section">
      <PageTitle title={t.title} lead={t.lead} />
      <DecisionQueue count={queue.length} label={t.queueLabel} empty={t.empty}>
        {queue.map((op) => {
          const operation = operationOf(op);
          const people = [t.parties(operation.clientName, operation.executorName), ...(op.type === "SPLIT_MASTER" ? [operation.account] : [])];
          return (
            <QueueCard key={op.id} title={t.types[op.type]} meta={t.waiting(op.ageDays)}>
              <OperationFacts amountTiyn={op.amountTiyn} dealId={op.dealId} dealNumber={op.dealNumber} dealTitle={op.dealTitle} people={people} />
              {op.awaitsRelease ? <p className="text-body text-muted">{t.awaitsRelease}</p> : <OperationDecision device={device} operation={operation} today={today} />}
            </QueueCard>
          );
        })}
      </DecisionQueue>
      {failed.length > 0 && (
        <Section title={t.failedTitle} id="failed">
          <p className="text-body text-muted desktop:max-w-measure">{t.failedLead}</p>
          <DecisionQueue count={failed.length} label={t.failedLabel} empty={t.failedEmpty}>
            {failed.map((op) => (
              <QueueCard
                key={op.id}
                headingLevel={3}
                title={t.types[op.type]}
                meta={[t.failedAt(formatDateTime(op.failedAt)), ...(op.error ? [t.failedReason(op.error)] : [])].join(" · ")}
              >
                <OperationFacts amountTiyn={op.amountTiyn} dealId={op.dealId} dealNumber={op.dealNumber} dealTitle={op.dealTitle} />
                <RetryForm transactionId={op.id} result={t.retried(t.operation(t.types[op.type], formatTiyn(op.amountTiyn), op.dealNumber))} />
              </QueueCard>
            ))}
          </DecisionQueue>
        </Section>
      )}
    </Stack>
  );
}
