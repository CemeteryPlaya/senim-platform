"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { DisputeReason } from "@/generated/prisma/enums";
import { ActionDock, Button, Card, ConfirmDialog, Explain, Narrow, PageTitle, RadioCard, RadioGroup, Stack, TextArea, toast, Uploader } from "@/kit";
import { PHOTO_ACCEPT } from "@/features/upload/transfer";
import type { Device } from "@/platform/device";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { LeaveGuard } from "../../../_shell/LeaveGuard";
import { PhotoError, usePhotoRefusal } from "../../../_upload/usePhotoRefusal";
import { usePhotoUploads } from "../../../_upload/usePhotoUploads";
import { openDisputeAction } from "./actions";
import type { DealSide } from "../../../_shell/side";
import { disputeTexts, MAX_PHOTOS, REASONS, TEXT_MAX, TEXT_MIN, textValid } from "./dispute-view";

const FORM = "dispute-form";

type Props = { dealId: string; side: DealSide; dealTitle: string; backHref: string; device: Device };

/**
 * Форма «Открыть спор» (тексты по стороне — `side`): причина (радио), описание (обязательное), фото (по желанию), пояснение «Что будет дальше».
 * «Открыть спор» сперва проверяет поля, потом спрашивает подтверждение с точным текстом последствий и только тогда
 * вызывает действие. Двойное нажатие: окно не принимает второй клик, форма не отправляется повторно, а модуль даёт
 * один спор на сделку. После успеха — тост и возврат на карточку сделки.
 */
export function DisputeForm({ dealId, side, dealTitle, backHref, device }: Props) {
  const all = disputeTexts(side);
  const t = all.form;
  const router = useRouter();
  const [reason, setReason] = useState<DisputeReason | null>(null);
  const [description, setDescription] = useState("");
  // Форма — хуку: ошибка поля прокручивается к глазам и снимается, как только его правят.
  const formRef = useRef<HTMLFormElement>(null);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState(false);
  const uploads = usePhotoUploads("DISPUTE", [], t.photoName);
  const { section: photoSection, error: photoError, refuse: refusePhotos } = usePhotoRefusal(uploads.blocked);
  const form = useActionForm(openDisputeAction, {
    formRef,
    // Значения держит состояние формы; схема действия на сервере проверяет причину и тексты.
    // Причина выбрана: «Открыть спор» сперва проверяет поля. Запасное значение не достигается; схему на сервере это не обходит.
    toInput: () => ({ dealId, reason: reason ?? DisputeReason.OTHER, description, photoIds: uploads.fileIds }),
    onSuccess: () => {
      setDone(true);
      toast(t.opened);
      router.replace(backHref);
    },
  });
  const { fieldErrors } = form;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploads.blocked === "uploading") {
      toast(t.uploading);
      return;
    }
    if (uploads.blocked === "failed") return refusePhotos();
    const next = { ...(reason ? {} : { reason: t.errors.reason }), ...(textValid(description) ? {} : { description: t.errors.description }) };
    form.reject(next);
    if (Object.keys(next).length === 0) setConfirm(true);
  }

  async function open(): Promise<boolean> {
    await form.submit(new FormData());
    return true;
  }

  return (
    <Narrow>
      <Stack gap="section">
        <PageTitle title={t.title} back={{ href: backHref, label: dealTitle }} lead={t.lead} />
        <Card>
          <form id={FORM} ref={formRef} method="post" onSubmit={submit} noValidate>
            <Stack gap="section">
              <RadioGroup legend={t.reasonLegend} {...(fieldErrors.reason ? { error: fieldErrors.reason } : {})}>
                {REASONS.map((key) => (
                  <RadioCard key={key} name="reason" value={key} label={all.reasons[key]} checked={reason === key} onChange={() => setReason(key)} />
                ))}
              </RadioGroup>
              <TextArea
                label={t.descriptionLabel}
                name="description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={TEXT_MAX}
                minLength={TEXT_MIN}
                rows={5}
                {...(fieldErrors.description ? { error: fieldErrors.description } : {})}
              />
              <div ref={photoSection} tabIndex={-1} className="flex min-w-0 flex-col gap-stack-group outline-none">
                <p className="text-sub font-medium text-ink">{t.photosTitle}</p>
                <Uploader
                  items={uploads.items}
                  max={MAX_PHOTOS}
                  accept={PHOTO_ACCEPT}
                  capture="environment"
                  label={t.addPhoto}
                  onAdd={uploads.add}
                  onRemove={uploads.remove}
                  onRetry={uploads.retry}
                  onReject={(_files, why) => toast.error(why === "type" ? t.rejectType : t.rejectLimit(MAX_PHOTOS))}
                />
                <PhotoError>{photoError}</PhotoError>
              </div>
              <FormError error={form.error} />
            </Stack>
          </form>
        </Card>
        <div>
          <Explain label={t.explain.label} title={t.explain.title} device={device}>
            {t.explain.points.map((point) => (
              <p key={point} className="mb-2 last:mb-0">
                {point}
              </p>
            ))}
          </Explain>
        </div>
        <ActionDock>
          <Button type="submit" form={FORM} disabled={done} pending={form.pending}>
            {t.submit}
          </Button>
        </ActionDock>
        <LeaveGuard dirty={!done && (reason !== null || description.trim() !== "" || uploads.items.length > 0)} device={device} />
        <ConfirmDialog
          device={device}
          tone="danger"
          open={confirm}
          onOpenChange={setConfirm}
          title={t.confirm.title}
          description={t.confirm.body}
          confirmLabel={t.confirm.confirm}
          cancelLabel={t.confirm.cancel}
          onConfirm={open}
        />
      </Stack>
    </Narrow>
  );
}
