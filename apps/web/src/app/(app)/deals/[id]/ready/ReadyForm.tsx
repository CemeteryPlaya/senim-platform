"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { GeoFix } from "@/features/delivery/request-location";
import { PHOTO_ACCEPT } from "@/features/upload/transfer";
import { masterSteps } from "@/i18n/ru/app/master-steps";
import { ActionDock, Button, Card, ConfirmDialog, Explain, Section, Stack, toast, Uploader } from "@/kit";
import type { Device } from "@/platform/device";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { LeaveGuard } from "../../../_shell/LeaveGuard";
import { useGeolocation } from "../../../_shell/useGeolocation";
import { PhotoError, usePhotoRefusal } from "../../../_upload/usePhotoRefusal";
import { usePhotoUploads } from "../../../_upload/usePhotoUploads";
import { submitReadyAction, type ReadyOutcome } from "./actions";
import { doneToast, MAX_PHOTOS, placeView, readyInput } from "./_parts/ready-view";

const t = masterSteps.ready;
const FORM = "ready-form";
/** Второе касание двойного нажатия «Сдать работу» приходится на окно, которое встаёт на место кнопки: столько оно не в счёт. */
const DOUBLE_TAP_MS = 500;

type Props = { dealId: string; dealHref: string; device: Device };

/**
 * Сдача работы: фото готовой мебели (обязательно, до 12, на телефоне — с камеры), место сдачи по нажатию «Отметить место
 * сдачи» (все состояния честные: не отмечено, определяем, отмечено, отказ, таймаут, не определилось, недоступно) и
 * пояснение «Зачем геолокация?». «Сдать работу» — одно главное действие: без фото или с незагруженным — ошибка у
 * фото; место ещё определяется — сдача дожидается ответа и берёт фото, какие есть к этому времени; без места сдача идёт
 * тоже (проверку расстояния решает модуль). Перед отправкой — окно: сколько фото, отмечено ли место и что сдачу не отменить.
 * Модуль даёт один переход. После — тост (сдано далеко — с расстоянием) и карточка сделки; отказ — окно закрыто, ошибка у фото.
 */
export function ReadyForm({ dealId, dealHref, device }: Props) {
  const router = useRouter();
  const geo = useGeolocation();
  const place = placeView(geo.state);
  const uploads = usePhotoUploads("DELIVERY", [], t.photos.name);
  // Пока сдача ждёт место, фото можно добавить и убрать: после ожидания берётся последнее, а не то, что было при нажатии.
  const latest = useRef(uploads);
  useEffect(() => {
    latest.current = uploads;
  });
  const { section: photos, error: unfinished, refuse: refusePhotos } = usePhotoRefusal(uploads.blocked);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [confirming, setConfirming] = useState<{ photos: number; located: boolean } | null>(null);
  const openedAt = useRef(0);
  const tooSoon = () => performance.now() - openedAt.current < DOUBLE_TAP_MS;
  const submitButton = useRef<HTMLButtonElement>(null);
  // Куда вернётся фокус после окна: отказались — к кнопке, сервер отказал — к фото с ошибкой.
  const returnTo = useRef<HTMLElement | null>(null);
  // Место, с которым уходит сдача: ответ геолокации, дождавшийся перед отправкой (состояние хука обновится позже).
  const fix = useRef<GeoFix | null>(null);
  const form = useActionForm(submitReadyAction, {
    toInput: () => readyInput(dealId, latest.current.fileIds, fix.current ? { status: "located", fix: fix.current } : geo.state),
    onSuccess: (result: ReadyOutcome) => {
      returnTo.current = submitButton.current;
      setDone(true);
      // Сдано далеко — тост называет расстояние (предупреждение, не запрет: так решил модуль).
      toast(doneToast(result).text);
      router.push(dealHref);
    },
  });
  const photosError = photoError ?? form.fieldErrors.photoIds ?? null;
  // Ошибка «нет фото» — фокус на раздел фото: диктор читает ошибку, на телефоне раздел прокручивается в вид.
  useEffect(() => {
    if (photosError) photos.current?.focus();
  }, [photosError, photos]);

  /** Фото готовы к сдаче; нет — человеку сказано почему. */
  function photosReady(): boolean {
    const { blocked, fileIds } = latest.current;
    if (blocked === "uploading") toast(t.photos.uploading);
    else if (blocked === "failed") {
      setPhotoError(null);
      refusePhotos();
    } else if (fileIds.length === 0) {
      setPhotoError(t.errors.photos);
      // Повторное нажатие с той же ошибкой — фокус снова на фото (эффект выше срабатывает только на смену текста).
      photos.current?.focus();
    } else return true;
    return false;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (done || waiting || form.pending) return;
    if (!photosReady()) return;
    setPhotoError(null);
    fix.current = null;
    if (geo.state.status === "locating") {
      // Место ещё определяется: дождаться ответа (успех или отказ) — сдача уйдёт с ним или без места.
      setWaiting(true);
      fix.current = await geo.request();
      setWaiting(false);
      if (!photosReady()) return;
    }
    openedAt.current = performance.now();
    returnTo.current = submitButton.current;
    setConfirming({ photos: latest.current.fileIds.length, located: fix.current !== null || geo.state.status === "located" });
  }

  async function handOver(): Promise<boolean> {
    if (tooSoon()) return false;
    returnTo.current = photos.current;
    await form.submit(new FormData());
    return true;
  }

  return (
    <>
      <Section title={t.photosTitle}>
        <Card>
          <form id={FORM} method="post" onSubmit={(event) => void submit(event)} noValidate>
            <div ref={photos} tabIndex={-1} className="flex flex-col gap-3 outline-none">
              <p className="text-sub text-muted">{t.photosLead}</p>
              <Uploader
                items={uploads.items}
                max={MAX_PHOTOS}
                accept={PHOTO_ACCEPT}
                capture="environment"
                label={t.photos.add}
                onAdd={(files) => {
                  setPhotoError(null);
                  uploads.add(files);
                }}
                onRemove={uploads.remove}
                onRetry={uploads.retry}
                onReject={(_files, why) => toast.error(why === "type" ? t.photos.rejectType : t.photos.rejectLimit(MAX_PHOTOS))}
              />
              <PhotoError>{unfinished ?? photosError}</PhotoError>
              <FormError error={form.error} atField={Boolean(form.fieldErrors.photoIds)} />
            </div>
          </form>
        </Card>
      </Section>
      <Section title={t.place.section}>
        <Card>
          <Stack>
            <p role="status" className={place.kind === "located" ? "text-headline text-ink" : "text-body text-ink"}>
              {place.text}
            </p>
            {place.button && (
              <div>
                <Button variant="secondary" pending={place.kind === "locating"} onClick={() => void geo.request()}>
                  {place.button}
                </Button>
              </div>
            )}
          </Stack>
        </Card>
        <div>
          <Explain label={t.place.explain.label} title={t.place.explain.title} device={device}>
            {t.place.explain.points.map((point) => (
              <p key={point} className="mb-2 last:mb-0">
                {point}
              </p>
            ))}
          </Explain>
        </div>
      </Section>
      <LeaveGuard dirty={!done && uploads.items.length > 0} device={device} />
      <ActionDock>
        <Button ref={submitButton} type="submit" form={FORM} pending={form.pending || waiting || done}>
          {t.submit}
        </Button>
      </ActionDock>
      <ConfirmDialog
        device={device}
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !tooSoon()) setConfirming(null);
        }}
        title={t.confirm.title}
        description={confirming ? t.confirm.body(confirming.photos, confirming.located) : ""}
        confirmLabel={t.confirm.confirm}
        cancelLabel={t.confirm.cancel}
        onConfirm={handOver}
        returnFocusTo={returnTo}
      />
    </>
  );
}
