import { ru } from "@/i18n/ru";
import { Card, List, ListRow, PhotoGallery, Section, Stack, TextLink } from "@/kit";
import type { DealSubject } from "@/modules/documents";

const t = ru.app.deal.ordered;

/**
 * «Что заказано» — вид мебели, размеры, материалы и пожелания теми же строками, что в п. 1.2 оферты (`readDealSubject`): на экране
 * подписи и на карточке обеих сторон, чтобы сверять мебель с заказом, не открывая PDF. Размеров и материалов нет — так и
 * сказано, со ссылкой на переписку. `beforeSign` — что условия после подписи не изменить (только экран подписи). Под строками — снимки помещения из заявки (в оферту они не входят).
 */
export function OrderedItems({
  subject,
  photos,
  chatHref,
  beforeSign,
}: {
  subject: DealSubject;
  photos: readonly { id: string; src: string }[];
  chatHref: string;
  beforeSign?: string;
}) {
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
            <span>{subject.described ? t.described : t.noParams}</span>
            <TextLink href={chatHref}>{t.ask}</TextLink>
          </p>
        )}
        {beforeSign && <p className="text-body text-ink">{beforeSign}</p>}
        {photos.length > 0 && (
          <Card>
            <Stack gap="tight">
              <p className="text-sub text-muted">{t.photos}</p>
              <PhotoGallery
                layout="strip"
                label={t.photos}
                photos={photos.map((photo, i) => ({ src: photo.src, alt: t.photoAlt(i + 1, photos.length), caption: t.photos }))}
              />
            </Stack>
          </Card>
        )}
      </Stack>
    </Section>
  );
}
