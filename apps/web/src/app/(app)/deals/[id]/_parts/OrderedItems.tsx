import { ru } from "@/i18n/ru";
import { Card, List, ListRow, Section, Stack, TextLink } from "@/kit";
import type { DealSubject } from "@/modules/documents";

const t = ru.app.deal.ordered;

/**
 * «Что заказано» — вид мебели, размеры, материалы и пожелания теми же строками, что в п. 1.2 оферты (`readDealSubject`): на экране
 * подписи и на карточке обеих сторон, чтобы сверять мебель с заказом, не открывая PDF. Размеров и материалов нет — так и
 * сказано, со ссылкой на переписку.
 */
export function OrderedItems({ subject, chatHref }: { subject: DealSubject; chatHref: string }) {
  return (
    <Section title={t.section}>
      <Stack gap="tight">
        {subject.rows.length > 0 && (
          <Card padded={false}>
            <List>
              {subject.rows.map((row) => (
                <ListRow key={row.label} label={row.label} value={<span className="whitespace-pre-line">{row.value}</span>} stacked />
              ))}
            </List>
          </Card>
        )}
        {!subject.hasParams && (
          <p className="flex flex-wrap items-center gap-x-3 text-body text-ink">
            <span>{t.noParams}</span>
            <TextLink href={chatHref}>{t.ask}</TextLink>
          </p>
        )}
      </Stack>
    </Section>
  );
}
