"use client";

import { requestCard } from "@/i18n/ru/app/request-card";
import { ActionDock, Button } from "@/kit";
import { randomKey } from "../../../_shell/client-key";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { forgetRepeatKey, repeatKey } from "../../new/wizard-memory";
import { repeatRequestAction } from "../actions";

const FORM = "request-repeat";

const withKey = (requestId: string) => ({ requestId, clientKey: repeatKey(requestId) ?? randomKey() });

/** Черновик прежнего ключа уже удалён или отправлен (CONFLICT) — сразу ещё раз с новым ключом. */
const repeat: typeof repeatRequestAction = async (input) => {
  const result = await repeatRequestAction(input);
  if (result.ok || result.code !== "CONFLICT") return result;
  forgetRepeatKey(input.requestId);
  return repeatRequestAction(withKey(input.requestId));
};

/**
 * Главное действие отменённой заявки: новый черновик с её ответами. Вернулся на карточку и нажал снова — тот же черновик,
 * пока он не удалён и не отправлен.
 */
export function RepeatRequest({ requestId }: { requestId: string }) {
  const form = useActionForm(repeat, { toInput: () => withKey(requestId) });
  return (
    <>
      <form id={FORM} method="post" onSubmit={form.onSubmit}>
        <FormError error={form.error} />
      </form>
      <ActionDock>
        <Button type="submit" form={FORM} pending={form.pending}>
          {requestCard.now.cancelled.action}
        </Button>
      </ActionDock>
    </>
  );
}
