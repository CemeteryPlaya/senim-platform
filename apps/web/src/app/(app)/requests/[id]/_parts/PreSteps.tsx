"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type RefObject } from "react";
import { ru } from "@/i18n/ru";
import { ActionDock, Button, ConfirmDialog, Dialog, handleActionError, HiddenField, Notice, Sheet, Stack, TextArea, toast, toastActionError } from "@/kit";
import type { Device } from "@/platform/device";
import { hasBuyerIdentity, type BuyerIdentity } from "../../../_parts/buyer-identity";
import { focusFirstField, IdentityFields, identityErrorAtField, useIdentityFields } from "../../../_parts/IdentityFields";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { LinkButton } from "../../../_shell/LinkButton";
import { to } from "../../../_shell/paths";
import { useSettle } from "../../../_shell/settle";
import { agreeToOfferAction, approveProjectAction, markDepositPaidAction, measurementNoDealAction, requestProjectChangesAction } from "../actions";

// Действия доофертных шагов покупателя (сценарии до оферты, флаг preContractFlows) — перенос `DepositClient`,
// `ProjectDecision`, `AgreeForm` и «Сделка не состоится» v1 на kit. Отправляет действие v2 с той же функцией модуля; успех —
// тост и обновлённый экран (следующий шаг), отказ — тост и обновлённый экран. Двойное нажатие гасит окно подтверждения
// (кнопка в ожидании), повтор после успеха — отказ модуля без второго эффекта.

const t = ru.app.buyerPreContract;
const CANCEL = ru.common.actions.cancel;

/** «Я внёс залог мастеру напрямую»: главное действие шага, с подтверждением (как в v1). */
export function DepositMark({ device, offerId }: { device: Device; offerId: string }) {
  const router = useRouter();
  const settle = useSettle();
  return (
    <ActionDock>
      <ConfirmDialog
        device={device}
        trigger={<Button>{t.deposit.mark}</Button>}
        title={t.deposit.dialog.title}
        description={t.deposit.dialog.body}
        confirmLabel={t.deposit.dialog.action}
        cancelLabel={CANCEL}
        onConfirm={async () =>
          settle(await markDepositPaidAction({ offerId }), () => {
            toast(t.deposit.done);
            router.refresh();
          })
        }
      />
    </ActionDock>
  );
}

/** Комментарий к проекту внутри окна: монтируется при каждом открытии — прошлые ошибки не остаются. Ошибка — у поля. */
function ChangesForm({ device, projectId, onDone }: { device: Device; projectId: string; onDone: () => void }) {
  const form = useActionForm(requestProjectChangesAction, { onSuccess: onDone });
  const [comment, setComment] = useState("");
  return (
    <form onSubmit={form.onSubmit} noValidate>
      <Stack>
        <HiddenField name="projectId" value={projectId} />
        <TextArea
          label={t.project.changes.label}
          name="comment"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          maxLength={COMMENT_MAX}
          rows={4}
          {...(form.fieldErrors.comment ? { error: form.fieldErrors.comment } : {})}
        />
        {form.error && !form.fieldErrors.comment && (
          <Notice tone="danger" live>
            {form.error}
          </Notice>
        )}
        <Button type="submit" full={device === "mobile"} pending={form.pending}>
          {t.project.changes.submit}
        </Button>
      </Stack>
    </form>
  );
}

/** Предел комментария к проекту — как у схемы модуля (`requestProjectChangesSchema`). */
const COMMENT_MAX = 1000;

/**
 * «Внести изменения» в проект (как `ProjectDecision` v1): тихая кнопка-ссылка под проектом, комментарий — в шторке
 * (телефон) или окне (компьютер). После отправки окно закрывается и экран обновляется («ждём новую версию»).
 */
export function ProjectChanges({ device, projectId }: { device: Device; projectId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const change = (next: boolean) => {
    setOpen(next);
    if (!next) router.refresh();
  };
  const Window = device === "mobile" ? Sheet : Dialog;
  return (
    <div className="flex">
      <Window title={t.project.changes.title} description={t.project.changes.description} trigger={<LinkButton label={t.project.changes.action} />} open={open} onOpenChange={change}>
        <ChangesForm
          device={device}
          projectId={projectId}
          onDone={() => {
            toast(t.project.changes.done);
            change(false);
          }}
        />
      </Window>
    </div>
  );
}

/**
 * «Утвердить проект» — главное действие шага в доке, с подтверждением. `afterOffer` — «оферта до замера»: утверждение
 * фиксирует цену в пределах допуска.
 */
export function ProjectApprove({ device, projectId, afterOffer }: { device: Device; projectId: string; afterOffer: boolean }) {
  const router = useRouter();
  const settle = useSettle();
  return (
    <ActionDock>
      <ConfirmDialog
        device={device}
        trigger={<Button>{t.project.approve}</Button>}
        title={t.project.approveDialog.title}
        description={afterOffer ? t.project.approveDialog.bodyAfterOffer : t.project.approveDialog.body}
        confirmLabel={t.project.approveDialog.action}
        cancelLabel={CANCEL}
        onConfirm={async () =>
          settle(await approveProjectAction({ projectId }), () => {
            toast(t.project.approved);
            router.refresh();
          })
        }
      />
    </ActionDock>
  );
}

/**
 * «Согласен, перейти к оферте» (как `AgreeForm` v1): одна кнопка в доке; пока ответ идёт — кнопка в ожидании и повтор не
 * уходит. Успех — на экран сделки (оферта ждёт подписи); отказ — тост и обновлённый экран (IDENTITY_REQUIRED, если ФИО и
 * ИИН пропали, пока экран был открыт, — тот же тост: экран перерисуется с формой). У покупателя без ФИО и ИИН кнопка
 * открывает окно с их полями (`AgreeWithIdentity`): без них сделка с офертой не создаётся.
 */
export function AgreeButton({ requestId, device, identity }: { requestId: string; device: Device; identity: BuyerIdentity }) {
  return hasBuyerIdentity(identity) ? <AgreeNow requestId={requestId} /> : <AgreeWithIdentity requestId={requestId} device={device} identity={identity} />;
}

const dealHref = (dealId: string) => to(`/deals/${encodeURIComponent(dealId)}`);

function AgreeNow({ requestId }: { requestId: string }) {
  const router = useRouter();
  const settle = useSettle();
  const [pending, setPending] = useState(false);
  async function agree() {
    if (pending) return;
    setPending(true);
    try {
      settle(await agreeToOfferAction({ requestId }), ({ dealId }) => router.push(dealHref(dealId)));
    } catch (e) {
      // Сбой связи — тост; устаревшая вкладка — перезагрузка или тост с кнопкой «Обновить».
      const view = handleActionError(e);
      if (view) toastActionError(view);
    } finally {
      setPending(false);
    }
  }
  return (
    <ActionDock>
      <Button pending={pending} onClick={() => void agree()}>
        {t.agree.submit}
      </Button>
    </ActionDock>
  );
}

/**
 * Согласие с ФИО и ИИН внутри окна: монтируется при каждом открытии. Ошибки — у полей (формат, «ИИН уже указан» со
 * ссылкой в поддержку, лимит), прочие — общей строкой; успех — экран сделки.
 */
export function AgreeForm({
  requestId,
  device,
  identity,
  formRef,
}: {
  requestId: string;
  device: Device;
  identity: BuyerIdentity;
  formRef?: RefObject<HTMLFormElement | null>;
}) {
  const router = useRouter();
  const form = useActionForm(agreeToOfferAction, { onSuccess: ({ dealId }) => router.push(dealHref(dealId)) });
  const shown = useIdentityFields(identity, form.fieldErrors);
  return (
    <form method="post" ref={formRef} onSubmit={form.onSubmit} noValidate>
      <Stack>
        <HiddenField name="requestId" value={requestId} />
        <IdentityFields identity={identity} shown={shown} errors={form.fieldErrors} />
        <FormError error={form.error} atField={identityErrorAtField(form.fieldErrors)} />
        <Button type="submit" full={device === "mobile"} pending={form.pending}>
          {t.agree.identity.submit}
        </Button>
      </Stack>
    </form>
  );
}

function AgreeWithIdentity({ requestId, device, identity }: { requestId: string; device: Device; identity: BuyerIdentity }) {
  const formRef = useRef<HTMLFormElement>(null);
  const Window = device === "mobile" ? Sheet : Dialog;
  return (
    <ActionDock>
      <Window
        title={t.agree.identity.title}
        trigger={<Button>{t.agree.submit}</Button>}
        onOpenAutoFocus={(event) => {
          if (focusFirstField(formRef.current)) event.preventDefault();
        }}
      >
        <AgreeForm requestId={requestId} device={device} identity={identity} formRef={formRef} />
      </Window>
    </ActionDock>
  );
}

/** «Сделка не состоится» — вторичное действие с подтверждением (необратимо: заявка снова открыта другим мастерам). */
export function NoDealButton({ device, measurementId, fee }: { device: Device; measurementId: string; fee: string | null }) {
  const router = useRouter();
  const settle = useSettle();
  return (
    <div className="flex">
      <ConfirmDialog
        device={device}
        tone="danger"
        trigger={<LinkButton label={t.noDeal.action} />}
        title={t.noDeal.dialog.title}
        description={fee ? `${t.noDeal.dialog.body} ${t.noDeal.dialog.fee(fee)}` : t.noDeal.dialog.body}
        confirmLabel={t.noDeal.dialog.action}
        cancelLabel={CANCEL}
        onConfirm={async () =>
          settle(await measurementNoDealAction({ measurementId, result: "" }), () => {
            toast(t.noDeal.done);
            router.refresh();
          })
        }
      />
    </div>
  );
}
