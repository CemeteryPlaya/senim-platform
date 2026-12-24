"use client";

import { useEffect, useRef } from "react";
import { operator } from "@/i18n/ru/app/operator";
import { Button, HiddenField, Stack } from "@/kit";
import type { Device } from "@/platform/device";
import { FormError } from "../../_shell/FormError";
import { closeChatAction, reopenChatAction } from "./chat-actions";
import { useDecisionDone } from "./decision";
import { useOperatorForm } from "./form";
import { ReasonWindow } from "./ReasonWindow";

const t = operator.chat;

type Props = {
  device: Device;
  offerId: string;
  /** Чат закрыт оператором: вместо «Закрыть» — «Открыть снова» (без причины). */
  closed: boolean;
  /** Подписи действий — общие с модулем переписки, приходят с сервера. */
  labels: { close: string; reason: string; reopen: string };
};

/** Закрыть переписку с причиной (окно) или открыть снова. Обе кнопки второстепенные: главное на экране — решение или сделка. */
export function ChatModeration({ device, offerId, closed, labels }: Props) {
  const anchor = useRef<HTMLDivElement>(null);
  const done = useDecisionDone(anchor);
  const shown = useRef(closed);
  // Кнопка сменилась вместе с состоянием чата: прежняя, на которой стоял фокус, исчезла — без этого он уходит в начало страницы.
  useEffect(() => {
    if (shown.current === closed) return;
    shown.current = closed;
    if (document.activeElement === document.body) anchor.current?.querySelector("button")?.focus();
  }, [closed]);
  const reopen = useOperatorForm(reopenChatAction, { onSuccess: () => done(t.reopened) });
  return (
    <div ref={anchor}>
      {closed ? (
        <form onSubmit={reopen.onSubmit} noValidate>
          <Stack gap="tight">
            <HiddenField name="offerId" value={offerId} />
            <FormError error={reopen.error} />
            <div>
              <Button type="submit" variant="secondary" pending={reopen.pending}>
                {labels.reopen}
              </Button>
            </div>
          </Stack>
        </form>
      ) : (
        <ReasonWindow
          device={device}
          action={closeChatAction}
          fields={{ offerId }}
          texts={{ open: labels.close, title: labels.close, description: t.closeLead, reason: labels.reason, submit: labels.close, done: t.closed }}
          onDone={done}
        />
      )}
    </div>
  );
}
