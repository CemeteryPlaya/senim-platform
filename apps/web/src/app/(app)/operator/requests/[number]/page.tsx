import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatDate } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { Card, DataTable, KeyValueList, List, ListRow, PageTitle, Section, Stack, StatusChip, TextLink } from "@/kit";
import type { CurrentUser } from "@/modules/identity";
import { getOperatorRequest } from "@/modules/operator";
import { getRequestContent, getRequestDesignFiles, type DesignFileView, type RequestContent } from "@/modules/requests";
import { isAppError } from "@/platform/errors";
import { requireOperator } from "../../../_shell/auth";
import { to } from "../../../_shell/paths";
import { detailRows, photoView } from "../../../executor/requests/[id]/_parts/request-view";
import { IdentityReveal } from "../../_parts/IdentityReveal";
import { Party } from "../../_parts/Party";
import { PhotoRow } from "../../_parts/PhotoRow";
import { requestNumberOf } from "../request-number";
import { FileVisibilityForm } from "./FileVisibilityForm";

const t = ru.app.operatorDisputes.requestFiles;

export const metadata: Metadata = { title: t.metaTitle };

type Props = { params: Promise<{ number: string }> };

async function load(user: CurrentUser, number: number) {
  try {
    const [request, content, { files }] = await Promise.all([getOperatorRequest(user, number), getRequestContent(user, number), getRequestDesignFiles(user, number)]);
    return { request, content, files };
  } catch (e) {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  }
}

const label = (f: DesignFileView) => (f.kind === "pdf" ? t.pdf(f.n) : t.photo(f.n));

/** О чём заявка и чья она. Адреса нет: до оферты он не нужен и оператору. ИИН — если уже указан, полностью — по нажатию. */
function Summary({ request }: { request: Awaited<ReturnType<typeof getOperatorRequest>> }) {
  const s = t.summary;
  return (
    <Section title={s.title} id="request">
      <Card padded={false}>
        <KeyValueList
          items={[
            { label: s.type, value: request.typeName ?? s.typeNone },
            { label: s.city, value: request.city },
            ...(request.segment ? [{ label: s.segment, value: ru.app.operatorDisputes.requests.segments[request.segment] }] : []),
            { label: s.status, value: ru.requests.status[request.status] },
            { label: s.client, value: <Party name={request.clientName ?? ru.operator.nameNotSet} phone={request.clientPhone} /> },
            ...(request.clientIinLast4 ? [{ label: s.clientIin, value: <IdentityReveal userId={request.clientId} last4={request.clientIinLast4} /> }] : []),
            { label: request.published ? s.published : s.created, value: formatDate(request.at) },
          ]}
        />
      </Card>
    </Section>
  );
}

/**
 * Что покупатель написал и снял — теми же строками, что видит мастер: заявку без откликов оператор разбирает по телефону и
 * должен знать, о чём она. Город и уровень — уже в карточке выше; черновик не показывается.
 */
function Content({ content }: { content: RequestContent | null }) {
  const rows = content ? detailRows({ ...content, segment: null, city: "", address: null, location: null }) : [];
  const photos = content ? photoView(content.photos) : [];
  return (
    <Section title={t.contentTitle} id="content">
      {rows.length === 0 && photos.length === 0 ? (
        <Card>
          <p className="text-body text-muted">{content ? t.contentEmpty : t.contentDraft}</p>
        </Card>
      ) : (
        rows.length > 0 && (
          <Card padded={false}>
            <List>
              {rows.map((row) => (
                <ListRow key={row.label} label={row.label} value={<span className="whitespace-pre-line">{row.value}</span>} stacked={row.stacked} />
              ))}
            </List>
          </Card>
        )
      )}
      {photos.length > 0 && (
        <Card>
          <PhotoRow photos={photos} />
        </Card>
      )}
    </Section>
  );
}

/**
 * Заявка для оператора: сверху — карточка (вид мебели, город, уровень, статус, покупатель с телефоном, дата), затем что он просит, ниже — дизайн-проект покупателя (фото и PDF по порядку, ссылки на 15 минут, в новой вкладке) — у каждого «Скрыть»
 * или «Вернуть». Скрытый файл не видят мастера и сделка, покупатель видит пометку. Сюда ведут номер и форма «Открыть заявку» на
 * «Заявках без откликов» и ссылка «Заявка и её файлы» в карточке сделки. Главной кнопки нет: кнопки файлов равноправны.
 * Вводная «как скрыть файл» — только когда файлы есть; у черновика раздела файлов нет. Номер не число или заявки нет — 404.
 */
export default async function RequestFilesPage({ params }: Props) {
  const { number: raw } = await params;
  const user = await requireOperator(to(`/operator/requests/${encodeURIComponent(raw)}`));
  const number = requestNumberOf(raw);
  if (number === null) notFound();
  const { request, content, files } = await load(user, number);
  const c = t.columns;

  return (
    <Stack gap="section">
      <PageTitle title={t.title(number)} back={{ href: to("/operator/requests"), label: t.back }} {...(files.length > 0 ? { lead: t.lead } : {})} />
      <Summary request={request} />
      <Content content={content} />
      {content && (
        <Section title={t.filesTitle} id="files">
          <DataTable
            caption={t.tableCaption}
            captionHidden
            rows={files}
            rowKey={(f) => f.id}
            empty={t.empty}
            columns={[
              {
                key: "file",
                header: c.file,
                rowHeader: true,
                cell: (f) => (
                  <TextLink href={f.src} external>
                    {label(f)}
                  </TextLink>
                ),
              },
              { key: "state", header: c.state, cell: (f) => <StatusChip tone={f.hidden ? "warn" : "neutral"}>{f.hidden ? t.hidden : t.shown}</StatusChip> },
              { key: "action", header: c.action, cell: (f) => <FileVisibilityForm fileId={f.id} hidden={f.hidden} file={label(f)} /> },
            ]}
          />
        </Section>
      )}
    </Stack>
  );
}
