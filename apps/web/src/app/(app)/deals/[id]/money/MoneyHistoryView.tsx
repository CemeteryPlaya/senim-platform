import { ru } from "@/i18n/ru";
import { Card, List, ListItem, MoneyPanel, PageTitle, Section, Split, Stack, TextLink, Timeline, type TimelineItem } from "@/kit";
import type { Device } from "@/platform/device";
import type { DealSide } from "../../../_shell/side";
import type { MoneyView } from "../_parts/deal-card";
import { ShareButton } from "./ShareButton";
import type { OperationRow } from "./money-view";

const t = ru.app.deal.money;

export type MoneyDocument = { id: string; name: string; status: string | null; href: string; open: string; shareable: boolean };

export type MoneyHistoryModel = {
  /** Чьими глазами: покупатель или мастер (тексты и состав экрана). */
  side: DealSide;
  dealTitle: string;
  backHref: string;
  number: number;
  /** `null` — сделку отменили до оплаты: платить уже нечего. */
  money: MoneyView | null;
  operations: OperationRow[];
  /** Выписка и акт; `shareable` («Поделиться») — только у покупателя. */
  documents: MoneyDocument[];
};

/**
 * История денег: блок денег (тот же вид, что на карточке сделки, из журнала), операции журнала лентой — свежие сверху
 * (номер операции банка — только здесь), выписка и акт («Открыть …» и «Поделиться»). Главного действия на экране нет: он
 * справочный. Телефон — одна колонка; компьютер покупателя — `Split`: слева деньги и операции, справа «Выписка и акт».
 * Мастеру — тексты мастера, выписка и акт без «Поделиться».
 */
export function MoneyHistoryView({ model, device }: { model: MoneyHistoryModel; device: Device }) {
  const m = model.money;
  const master = model.side === "EXECUTOR";
  const tx = master ? ru.app.masterMoney : t;
  // Пояснение «Что это?» — по факту состояния из вида денег (до приёмки — деньги в банке, после — оплата мастеру).
  const label = master ? ru.app.masterDeal.card.money.explain.label : ru.app.deal.card.money.explain.label;
  const explain = m?.explain && { label, title: m.explain.title, body: <p>{m.explain.body}</p> };
  const items: TimelineItem[] = model.operations.map((row) => ({
    title: row.title,
    time: row.time,
    ...(row.amount !== undefined ? { amount: row.amount } : {}),
    ...(row.text ? { text: row.text } : {}),
    // Документ-основание оплаты (PDF) — ссылка внутри строки операции, подпись по виду документа («Открыть оферту»).
    ...(row.kind === "hold" && row.basis ? { link: { label: row.basis.label, href: row.basis.href, external: true } } : {}),
  }));
  const title = <PageTitle title={tx.title} back={{ href: model.backHref, label: model.dealTitle }} lead={tx.lead(model.number)} />;
  const money = (
    <Stack gap="section">
      {m && (
        <Stack gap="tight">
          <MoneyPanel
            tone={m.tone}
            title={m.title}
            amount={m.amount}
            rows={m.rows.map(({ explain: here, ...row }) => (here && explain ? { ...row, explain } : row))}
            {...(m.note ? { note: m.note } : {})}
            device={device}
          />
          {m.proof && <p className="text-sub text-muted">{m.proof}</p>}
        </Stack>
      )}
      <Section title={tx.operations}>
        <Card>{items.length === 0 ? <p className="text-body text-muted">{tx.empty}</p> : <Timeline label={tx.operationsLabel} items={items} />}</Card>
      </Section>
    </Stack>
  );
  const docs = model.documents;
  const documents = (
    <Section title={t.documentsSection}>
      {docs.length === 0 ? (
        <Card>
          <p className="text-body text-muted">{t.documentsEmpty}</p>
        </Card>
      ) : (
        <Card padded={false}>
          <List>
            {docs.map((doc) => (
              <ListItem key={doc.id}>
                <div className="flex flex-col gap-2 px-card py-3">
                  <span className="flex flex-col gap-1">
                    <span className="text-body text-ink wrap-break-word">{doc.name}</span>
                    {doc.status && <span className="text-sub text-muted">{doc.status}</span>}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <TextLink href={doc.href} external>
                      {doc.open}
                    </TextLink>
                    {doc.shareable && <ShareButton documentId={doc.id} name={doc.name} device={device} />}
                  </span>
                </div>
              </ListItem>
            ))}
          </List>
        </Card>
      )}
    </Section>
  );
  if (device === "desktop") {
    return (
      <Stack gap="section">
        {title}
        <Split main={money} aside={documents} />
      </Stack>
    );
  }
  return (
    <Stack gap="section">
      {title}
      {money}
      {documents}
    </Stack>
  );
}
