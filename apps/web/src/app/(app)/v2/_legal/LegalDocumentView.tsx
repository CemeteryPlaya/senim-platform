import { ru } from "@/i18n/ru";
import type { LegalDocument } from "@/i18n/ru/legal";
import { Card, List, ListRow, PageTitle, Section, Split, Stack } from "@/kit";
import type { Device } from "@/platform/device";
import { to } from "../../_shell/paths";

const t = ru.legal.view;

export type LegalDocumentViewProps = {
  doc: LegalDocument;
  /** Адрес страницы документа без префикса (`/offer`): якоря оглавления — `<адрес>#<id раздела>`. */
  path: string;
  device: Device;
};

/**
 * Страница документа площадки (публичная оферта, политика конфиденциальности): заголовок с «Назад», строка «Редакция от …»
 * (если дата редакции есть), нумерованные разделы с якорями, текст `text-body`. Компьютер — `Split` с прилипающим
 * оглавлением справа (как «О сервисе»); телефон — одна колонка без оглавления. Главного действия нет: это документ.
 * Страница открыта всем, в том числе вошедшему с непройденными первыми шагами: человек на шаге согласия читает политику
 * и возвращается к шагу, барьер первых шагов здесь не вызывается.
 */
export function LegalDocumentView({ doc, path, device }: LegalDocumentViewProps) {
  const href = to(path);
  const toc =
    device === "desktop" ? (
      <Section title={t.tocTitle}>
        <Card padded={false}>
          <List>
            {doc.sections.map((s) => (
              // Якорь на этой же странице: без шеврона (он про переход на другой экран).
              <ListRow key={s.id} label={s.heading} href={`${href}#${s.id}`} chevron={false} />
            ))}
          </List>
        </Card>
      </Section>
    ) : null;

  return (
    <Stack gap="section">
      <PageTitle title={doc.title} back={{ href: to("/"), label: t.backLabel }} lead={doc.edition ? t.edition(doc.edition) : undefined} />
      <Split
        stickyAside={device === "desktop"}
        main={
          <Stack gap="section">
            {doc.sections.map((s) => (
              <Section key={s.id} id={s.id} title={s.heading}>
                <Card>
                  <Stack>
                    {s.paragraphs.map((p) => (
                      <p key={p} className="text-body text-ink">
                        {p}
                      </p>
                    ))}
                  </Stack>
                </Card>
              </Section>
            ))}
          </Stack>
        }
        aside={toc}
      />
    </Stack>
  );
}
