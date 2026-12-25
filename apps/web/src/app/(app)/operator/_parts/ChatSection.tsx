import { formatDateTime } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { Card, DisclosureList, Disclosure, Notice, Section } from "@/kit";
import { getChat, type ChatView } from "@/modules/companies";
import type { CurrentUser } from "@/modules/identity";
import type { Device } from "@/platform/device";
import { isAppError } from "@/platform/errors";
import { ChatModeration } from "./ChatModeration";
import { PhotoRow, type LabelledPhoto } from "./PhotoRow";

const t = ru.app.operator.chat;
const m = ru.companies.chat.moderation;

/** Сколько последних сообщений видно сразу; остальные — под раскрытием, чтобы карточка не превращалась в ленту. */
const SHOWN = 10;

type Line = { id: string; author: string; time: string; text: string; photos: LabelledPhoto[] };

/** Сообщения для оператора: авторы — «Покупатель» и «Мастер» (модуль подписывает мастера номером), фото — рядом с текстом. */
function linesOf(chat: ChatView): Line[] {
  return chat.messages.map((message) => {
    const author = message.author === chat.counterpart ? t.authors.EXECUTOR : t.authors.CLIENT;
    return {
      id: message.id,
      author,
      time: formatDateTime(message.sentAt),
      text: message.text,
      photos: chat.attachments.filter((a) => a.messageId === message.id).map((a, i) => ({ id: a.id, src: a.url, preview: a.previewUrl, alt: t.photoAlt(author, i + 1) })),
    };
  });
}

function Messages({ lines }: { lines: readonly Line[] }) {
  return (
    <ol aria-label={t.listLabel} className="flex flex-col">
      {lines.map((line) => (
        <li key={line.id} className="flex min-w-0 flex-col gap-1 border-b border-line py-3 first:pt-0 last:border-b-0 last:pb-0">
          <p className="text-sub text-muted">{t.message(line.author, line.time)}</p>
          {line.text && <p className="text-body wrap-break-word whitespace-pre-line text-ink">{line.text}</p>}
          {line.photos.length > 0 && <PhotoRow photos={line.photos} />}
        </li>
      ))}
    </ol>
  );
}

/** Переписка для карточки; отказ модуля (нет прав, отклика нет) — `null`: из-за неё карточка спора или сделки не падает. */
export async function loadChat(user: CurrentUser, offerId: string): Promise<ChatView | null> {
  try {
    return await getChat(user, offerId, { attachments: true });
  } catch (e) {
    if (isAppError(e)) return null;
    throw e;
  }
}

/**
 * Переписка покупателя и мастера на карточках спора и сделки: оператор только читает. «Закрыть чат» — с причиной, закрытый
 * чат называет её и открывается снова. Контакты в тексте уже скрыты модулем. Серверный компонент; переписку читает страница
 * (`loadChat`).
 */
export function ChatSection({ chat, device }: { chat: ChatView | null; device: Device }) {
  const lines = chat ? linesOf(chat) : [];
  const earlier = lines.slice(0, -SHOWN);
  return (
    <Section title={t.title} id="chat">
      {chat?.closedByOperator && (
        <Notice tone="info" title={m.closedTitle}>
          {m.closedReason(chat.closedByOperator.reason)}
        </Notice>
      )}
      {earlier.length > 0 && (
        <DisclosureList label={t.earlier(earlier.length)}>
          <Disclosure title={t.earlier(earlier.length)}>
            <Messages lines={earlier} />
          </Disclosure>
        </DisclosureList>
      )}
      <Card>{lines.length > 0 ? <Messages lines={lines.slice(-SHOWN)} /> : <p className="text-body text-muted">{chat ? t.empty : t.unavailable}</p>}</Card>
      {chat?.canModerate && (
        <ChatModeration device={device} offerId={chat.offerId} closed={chat.closedByOperator !== null} labels={{ close: m.close, reason: m.reasonLabel, reopen: m.reopen }} />
      )}
    </Section>
  );
}
