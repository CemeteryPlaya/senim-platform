import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ru } from "@/i18n/ru";
import { Card, KeyValueList, Money, MoneyPanel, Notice, PageTitle, Section, Split, Stack, StatusChip, TextLink, Timeline } from "@/kit";
import { formatPhone } from "@/modules/identity";
import { getOperatorDeal, type OperatorDeal, type ReleasePackage } from "@/modules/operator";
import { getDevice } from "@/platform/device";
import { isAppError } from "@/platform/errors";
import { requireOperator } from "../../../_shell/auth";
import { to } from "../../../_shell/paths";
import { documentPdfHref } from "../../../deals/[id]/money/money-view";
import { ChatSection, loadChat } from "../../_parts/ChatSection";
import { DealDocuments } from "../_parts/DealDocuments";
import { dealMoney, journalTimeline } from "../_parts/deal-view";
import { ReceiptForm } from "./ReceiptForm";

const t = ru.app.operatorDeals;
const c = t.card;
const r = t.release;

export const metadata: Metadata = { title: c.metaTitle };

type Props = { params: Promise<{ id: string }> };

async function load(user: Awaited<ReturnType<typeof requireOperator>>, id: string) {
  try {
    return await getOperatorDeal(user, id);
  } catch (e) {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  }
}

/** Пакет для банка на раскрытие (docs/bank/03, раздел 4): суммы раздела из журнала, акт с подписями, расписка. */
function ReleaseSection({ dealId, pack }: { dealId: string; pack: ReleasePackage }) {
  const link = (id: string, label: string) => (
    <TextLink href={documentPdfHref(id)} external>
      {label}
    </TextLink>
  );
  /** Отклонённая часть остаётся со своей суммой и пометкой, пока операцию не повторят. */
  const part = (tiyn: bigint, rejected: boolean) => (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Money tiyn={tiyn} />
      {rejected && <StatusChip tone="danger">{r.rejected}</StatusChip>}
    </span>
  );
  return (
    <Section title={r.title} id="release">
      <p className="text-body text-muted desktop:max-w-measure">{pack.done ? r.done : r.lead}</p>
      <Card padded={false}>
        <KeyValueList
          items={[
            { label: r.total, value: <Money tiyn={pack.releaseTiyn} /> },
            { label: r.master, value: part(pack.masterTiyn, pack.masterRejected) },
            { label: r.platform, value: part(pack.platformTiyn, pack.platformRejected) },
            { label: r.act, value: pack.act ? link(pack.act.id, t.documents.open(t.documents.kinds.ACCEPTANCE_ACT, pack.act.number)) : r.actMissing },
            {
              label: r.receipt,
              value: pack.receipt ? (
                link(pack.receipt.id, r.receiptOpen(pack.receipt.number))
              ) : (
                <Stack gap="tight">
                  <ReceiptForm dealId={dealId} />
                  <StatusChip tone="warn">{r.notBankForm}</StatusChip>
                </Stack>
              ),
            },
          ]}
        />
      </Card>
    </Section>
  );
}

/**
 * Сторона сделки: имя, под ним телефон полностью, ссылкой «позвонить» (решение владельца 22.11.2026: оператор сверяет данные
 * и звонит для уточнения). Одна строка списка на человека.
 */
function Party({ name, phone }: { name: string; phone: string }) {
  return (
    <span className="flex flex-col items-start">
      <span>{name}</span>
      <TextLink href={`tel:${phone}`}>
        <span className="tabular-nums">{formatPhone(phone)}</span>
      </TextLink>
    </span>
  );
}

function Summary({ deal, settlement }: Pick<OperatorDeal, "deal" | "settlement">) {
  // Спор решён разделом или возвратом: суммы оферты уже не действуют и рядом с журналом читались бы как ошибка.
  const amounts = settlement
    ? [
        { label: c.settlement.payout, value: <Money tiyn={settlement.masterTiyn} /> },
        { label: c.settlement.refund, value: <Money tiyn={settlement.refundTiyn} /> },
        { label: c.settlement.platformIncome, value: <Money tiyn={settlement.platformTiyn} /> },
      ]
    : [
        { label: c.payout, value: <Money tiyn={deal.payoutTiyn} /> },
        { label: c.platformIncome, value: <Money tiyn={deal.platformIncomeTiyn} /> },
      ];
  return (
    <Section title={c.summary} id="summary">
      <Card padded={false}>
        <KeyValueList
          items={[
            { label: c.client, value: <Party name={deal.clientName ?? ru.operator.nameNotSet} phone={deal.clientPhone} /> },
            { label: c.executor, value: <Party name={c.executorValue(deal.executorNumber, deal.executorName)} phone={deal.executorPhone} /> },
            { label: c.offer, value: deal.signedAt ? c.offerSigned : c.offerNotSigned },
            { label: c.price, value: <Money tiyn={deal.priceTiyn} /> },
            // ADR-015: покупатель платит ровно цену — строка повторяла бы её. Остаётся у старых сделок с защитой сделки 2 %.
            ...(deal.buyerTotalTiyn !== deal.priceTiyn ? [{ label: c.buyerTotal, value: <Money tiyn={deal.buyerTotalTiyn} /> }] : []),
            ...amounts,
            { label: c.provider, value: t.providers[deal.provider] },
          ]}
        />
      </Card>
    </Section>
  );
}

/**
 * Карточка сделки оператора: деньги первым блоком — по журналу, а не по статусу; ждущие операции manual со ссылкой в очередь
 * денег (подтверждение и отказ банка там, со свежим кодом); пакет для банка на раскрытие и «Сформировать расписку»; журнал денег
 * с пометкой тестовой операции (она и чип «тестовая» видны только оператору); переписка сторон; сделка, документы с подписями и хэшами; ссылки
 * «Файлы заявки» и «История в журнале аудита» — одной группой. Главной кнопки нет:
 * это экран чтения, расписка — второстепенное действие. Несуществующая сделка — 404.
 */
export default async function OperatorDealPage({ params }: Props) {
  const { id } = await params;
  const user = await requireOperator(to(`/operator/deals/${encodeURIComponent(id)}`));
  const [card, device] = await Promise.all([load(user, id), getDevice()]);
  const { deal } = card;
  const chat = await loadChat(user, deal.offerId);
  const money = dealMoney(card.money, card.releasePackage?.masterRejected);

  return (
    <Stack gap="section">
      <PageTitle title={c.title(deal.number)} back={{ href: to("/operator/deals"), label: c.back }} lead={deal.title} />
      <Split
        main={
          <Stack gap="section">
            <Section title={c.now} id="money">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip tone="neutral">{card.awaitsBank ? t.settledByDispute : t.dealStatus[deal.status]}</StatusChip>
                {deal.isTest && <StatusChip tone="neutral">{t.testMark}</StatusChip>}
              </div>
              <MoneyPanel tone={money.tone} title={money.title} amount={money.amount} rows={money.rows} device={device} />
              {card.openDisputeId && (
                <Notice tone="warn">
                  <TextLink href={to(`/operator/disputes/${encodeURIComponent(card.openDisputeId)}`)}>{c.dispute}</TextLink>
                </Notice>
              )}
            </Section>
            {card.pending.length > 0 && (
              <Section title={c.pendingTitle} id="pending">
                <p className="text-body text-muted desktop:max-w-measure">{c.pendingLead}</p>
                <Card padded={false}>
                  <KeyValueList items={card.pending.map((op) => ({ label: t.moneyTypes[op.type], value: <Money tiyn={op.amountTiyn} /> }))} />
                </Card>
                <TextLink href={to("/operator/money")}>{c.pendingLink}</TextLink>
              </Section>
            )}
            {card.releasePackage && <ReleaseSection dealId={deal.id} pack={card.releasePackage} />}
            <Section title={c.journal} id="journal">
              <Card>
                {card.journal.length === 0 ? (
                  <p className="text-body text-muted">{c.journalEmpty}</p>
                ) : (
                  <Timeline label={c.journal} items={journalTimeline(card.journal)} />
                )}
              </Card>
            </Section>
            <ChatSection chat={chat} device={device} />
          </Stack>
        }
        aside={
          <Stack gap="section">
            <Summary deal={deal} settlement={card.settlement} />
            <Section title={c.documents} id="documents">
              <DealDocuments documents={card.documents} />
            </Section>
            <div className="flex flex-col items-start">
              <TextLink href={to(`/operator/requests/${deal.requestNumber}`)}>{ru.app.operatorDisputes.requestFiles.link}</TextLink>
              <TextLink href={`${to("/operator/audit")}?deal=${deal.number}`}>{c.audit}</TextLink>
            </div>
          </Stack>
        }
      />
    </Stack>
  );
}
