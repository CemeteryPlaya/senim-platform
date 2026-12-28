"use client";

import { toast, Uploader } from "@/kit";
import { PHOTO_ACCEPT } from "@/features/upload/transfer";
import type { DealSide } from "../../../_shell/side";
import { PhotoError, usePhotoRefusal } from "../../../_upload/usePhotoRefusal";
import { usePhotoUploads } from "../../../_upload/usePhotoUploads";
import { disputeTexts, MAX_PHOTOS } from "./dispute-view";

/**
 * Фото к спору — одни и те же у «Открыть спор», позиции и дополнения. `ready` — можно ли отправлять форму: пока фото
 * грузится — тост, не загрузилось — отказ у раздела фото.
 */
export function useDisputePhotos(side: DealSide) {
  const t = disputeTexts(side).form;
  const uploads = usePhotoUploads("DISPUTE", [], t.photoName);
  const { section, error, refuse } = usePhotoRefusal(uploads.blocked);
  function ready(): boolean {
    if (uploads.blocked === "uploading") toast(t.uploading);
    if (uploads.blocked === "failed") refuse();
    return uploads.blocked === null;
  }
  return { uploads, section, error, ready };
}

type Props = { side: DealSide } & Pick<ReturnType<typeof useDisputePhotos>, "uploads" | "section" | "error">;

/** Раздел формы «Фото (необязательно)» с загрузчиком. */
export function DisputePhotoField({ side, uploads, section, error }: Props) {
  const t = disputeTexts(side).form;
  return (
    <div ref={section} tabIndex={-1} className="flex min-w-0 flex-col gap-stack-group outline-none">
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
      <PhotoError>{error}</PhotoError>
    </div>
  );
}
