"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { PHOTO_ACCEPT } from "@/features/upload/transfer";
import { measurer } from "@/i18n/ru/app/measurer";
import { ActionDock, Button, Card, ConfirmDialog, LengthField, Section, Stack, TextArea, toast, Uploader } from "@/kit";
import { completeSiteMeasurementSchema, LIMITS } from "@/modules/requests/client";
import type { Device } from "@/platform/device";
import { useActionForm } from "../../../_shell/form";
import { useSettle } from "../../../_shell/settle";
import { PhotoError, usePhotoRefusal } from "../../../_upload/usePhotoRefusal";
import { usePhotoUploads } from "../../../_upload/usePhotoUploads";
import { firstErrors, visitInput, type VisitInput } from "../../_parts/visit-input";
import { completeSiteMeasurementAction } from "../actions";

const t = measurer.visit;
const FORM = "site-measurement";
const NOTES_MAX = 1000;

/**
 * Форма результата замера (как в v1): ширина, высота, глубина, заметки и фото помещения. «Отправить замер» — главное
 * действие экрана (док на телефоне). Ввод проверяет схема модуля сразу (ошибки — у полей), затем подтверждение: отправка
 * необратима — заявку увидят мастера. Пока фото грузятся или не загрузились, отправить нельзя. После успеха экран обновляется и показывает
 * итог замера; повтор нажатия не даёт второго эффекта (модуль отвечает отказом, кнопка занята).
 */
export function VisitForm({ siteMeasurementId, device }: { siteMeasurementId: string; device: Device }) {
  const router = useRouter();
  const settle = useSettle();
  const formRef = useRef<HTMLFormElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const uploads = usePhotoUploads("REQUEST_ROOM", [], t.photoName);
  const { section: photoSection, error: photoError, refuse: refusePhotos } = usePhotoRefusal(uploads.blocked);
  // Форма нужна ради ошибок у полей (`reject`: фокус на первое, правка снимает); отправляет подтверждение окна.
  const form = useActionForm(completeSiteMeasurementAction, { formRef });
  const [size, setSize] = useState({ width: "", height: "", depth: "" });
  const [notes, setNotes] = useState("");
  const [confirming, setConfirming] = useState<VisitInput | null>(null);
  const [sent, setSent] = useState(false);
  const err = form.fieldErrors;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sent) return;
    if (uploads.blocked === "uploading") {
      toast(t.uploading);
      return;
    }
    if (uploads.blocked === "failed") return refusePhotos();
    const parsed = completeSiteMeasurementSchema.safeParse(visitInput(siteMeasurementId, new FormData(event.currentTarget), uploads.fileIds));
    if (!parsed.success) {
      form.reject(firstErrors(parsed.error));
      return;
    }
    setConfirming(parsed.data);
  }

  async function confirm(): Promise<boolean> {
    if (confirming === null) return true;
    return settle(await completeSiteMeasurementAction(confirming), () => {
      setSent(true);
      toast(t.sent);
      router.refresh();
    });
  }

  // Док — следом за разделом формы, а не внутри него: на телефоне он последний в колонке экрана и прилипает к низу.
  return (
    <>
      <Section title={t.formTitle}>
        <Card>
          <form id={FORM} ref={formRef} method="post" onSubmit={onSubmit} noValidate>
            <Stack gap="section">
              <Stack>
                <LengthField label={t.width} name="widthCm" value={size.width} onChange={(width) => setSize({ ...size, width })} error={err.widthCm} />
                <LengthField label={t.height} name="heightCm" value={size.height} onChange={(height) => setSize({ ...size, height })} error={err.heightCm} />
                <LengthField label={t.depth} name="depthCm" value={size.depth} onChange={(depth) => setSize({ ...size, depth })} error={err.depthCm} />
              </Stack>
              <TextArea label={t.notes} name="notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={NOTES_MAX} error={err.notes} />
              <div ref={photoSection} tabIndex={-1} className="flex min-w-0 flex-col gap-stack-group outline-none">
                <p className="text-sub font-medium text-ink">{t.photos}</p>
                <Uploader
                  items={uploads.items}
                  max={LIMITS.photos}
                  accept={PHOTO_ACCEPT}
                  capture="environment"
                  label={t.photosAdd}
                  onAdd={uploads.add}
                  onRemove={uploads.remove}
                  onRetry={uploads.retry}
                  onReject={(_files, reason) => toast.error(reason === "type" ? t.rejectType : t.rejectLimit(LIMITS.photos))}
                />
                <PhotoError>{photoError ?? err.photoFileIds}</PhotoError>
              </div>
            </Stack>
          </form>
        </Card>
      </Section>
      <ActionDock>
        <Button ref={submitRef} type="submit" form={FORM} disabled={sent}>
          {t.submit}
        </Button>
      </ActionDock>
      <ConfirmDialog
        device={device}
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        returnFocusTo={submitRef}
        title={t.confirm.title}
        description={t.confirm.body}
        confirmLabel={t.confirm.action}
        onConfirm={confirm}
      />
    </>
  );
}
