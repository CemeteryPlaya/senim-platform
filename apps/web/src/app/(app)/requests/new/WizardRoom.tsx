"use client";

import { useState, type ReactNode } from "react";
import { buyerPreContract } from "@/i18n/ru/app/buyer-pre-contract";
import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { requests as requestsTexts } from "@/i18n/ru/requests";
import { Checkbox, HiddenField, Section, TextArea, toast, Uploader } from "@/kit";
import { LIMITS } from "@/modules/requests/client";
import { PHOTO_ACCEPT } from "@/features/upload/transfer";
import { PhotoError, usePhotoRefusal } from "../../_upload/usePhotoRefusal";
import { usePhotoUploads, type SavedPhoto } from "../../_upload/usePhotoUploads";
import { designItems, selfMeasureErrors, type SavedDesign } from "./steps";
import { WizardFrame, useWizardStep, type WizardBase } from "./WizardFrame";

const t = requestsApp.wizard.room;
const d = t.design;

/** Файлы своего дизайн-проекта: фото или PDF. */
const DESIGN_ACCEPT = `${PHOTO_ACCEPT},application/pdf,.pdf`;

type Props = {
  base: WizardBase;
  photos: readonly SavedPhoto[];
  description: string;
  /** Сохранённые файлы своего дизайн-проекта (`getDraft().design`). */
  design: readonly (SavedPhoto & SavedDesign)[];
  /** Отметка «убрал из файлов контакты» уже стоит. */
  designConfirmed: boolean;
  /** Онлайн-замер (флаг preContractFlows, сценарий «Онлайн-замер»): фото стены с рулеткой обязательно. */
  selfMeasure?: boolean;
  /** Иллюстрация ИИ на фото помещения (флаг `ai`, есть сохранённые фото): под формой шага — у неё свои поля и кнопка. */
  assist?: ReactNode;
};

/**
 * Шаг 3 «Фото и описание» (можно пропустить): фото места — загрузчик kit и прямая загрузка в хранилище (назначение
 * REQUEST_ROOM, HEIC и пределы — как в v1, проверяет модуль files), описание своими словами и блок «Свой дизайн-проект»
 * (REQUEST_DESIGN: фото или PDF, до 5 файлов; при файлах — обязательная отметка о контактах, её проверяет и сервер). Пока
 * файлы загружаются, «Дальше» и «Назад» ждут, не загрузился — ошибка у загрузчика; «Назад» сохраняет шаг; отклонённые файлы — тостом с причиной. К черновику
 * прикрепляются ровно выбранные файлы (модуль requests): пустой блок проекта уходит пустым списком — проект убирается.
 * Онлайн-замер (`selfMeasure`, флаг preContractFlows): шаг не пропускается — нужно хотя бы одно фото стены с рулеткой.
 */
export function WizardRoom({ base, photos, description, design, designConfirmed, selfMeasure = false, assist }: Props) {
  const uploads = usePhotoUploads("REQUEST_ROOM", photos, requestsTexts.wizard.room.photoAlt);
  const project = usePhotoUploads("REQUEST_DESIGN", design, d.photo);
  const { section: photoSection, error: photoError, refuse: refusePhotos } = usePhotoRefusal(uploads.blocked);
  const { section: designSection, error: designError, refuse: refuseDesign } = usePhotoRefusal(project.blocked);
  // Отметка подтверждает именно эти файлы: новый файл проекта снимает её — нужно проверить и подтвердить заново;
  // удаление файла её не снимает (в оставшихся контактов не прибавилось).
  const [confirmed, setConfirmed] = useState(designConfirmed);
  const addDesign = (files: File[]) => {
    setConfirmed(false);
    project.add(files);
  };
  // Кнопка в ожидании — только пока файлы грузятся: у ошибки она нажимается, иначе человек не узнал бы, что мешает.
  const busy = uploads.blocked === "uploading" || project.blocked === "uploading";
  function onBlocked() {
    if (busy) return void toast(t.uploading);
    // Ошибка у обоих загрузчиков — фокус остаётся на первом.
    if (project.blocked) refuseDesign();
    if (uploads.blocked) refusePhotos();
  }
  // «Назад» тоже сохраняет шаг: загруженные файлы и описание не теряются (файл грузится или не загрузился — объясняет).
  const form = useWizardStep("room", base, {
    blocked: { when: uploads.blocked !== null || project.blocked !== null, onBlocked },
    saveOnBack: true,
    ...(selfMeasure ? { check: (fd: FormData) => selfMeasureErrors("room", fd) } : {}),
  });
  return (
    <WizardFrame base={base} title={t.title} lead={selfMeasure ? buyerPreContract.wizard.roomLead : t.lead} form={form} busy={busy} footer={assist}>
      <div ref={photoSection} tabIndex={-1} className="flex min-w-0 flex-col gap-stack-group outline-none">
        <Uploader
          items={uploads.items}
          max={LIMITS.photos}
          accept={PHOTO_ACCEPT}
          capture="environment"
          label={t.addPhoto}
          onAdd={uploads.add}
          onRemove={uploads.remove}
          onRetry={uploads.retry}
          onReject={(_files, reason) => toast.error(reason === "type" ? t.rejectType : t.rejectLimit(LIMITS.photos))}
        />
        <PhotoError>{photoError}</PhotoError>
      </div>
      {uploads.fileIds.map((id) => (
        <HiddenField key={id} name="photoFileIds" value={id} />
      ))}
      <TextArea label={t.description} name="description" maxLength={LIMITS.description} defaultValue={description} error={form.errors.description} />
      <Section title={d.title}>
        <p className="text-body text-muted">{d.hint}</p>
        <div ref={designSection} tabIndex={-1} className="flex min-w-0 flex-col gap-stack-group outline-none">
          <Uploader
            items={designItems(project.items, design)}
            max={LIMITS.designFiles}
            accept={DESIGN_ACCEPT}
            label={d.add}
            onAdd={addDesign}
            onRemove={project.remove}
            onRetry={project.retry}
            onReject={(_files, reason) => toast.error(reason === "type" ? d.rejectType : d.rejectLimit(LIMITS.designFiles))}
          />
          <PhotoError>{designError}</PhotoError>
        </div>
        {project.fileIds.map((id) => (
          <HiddenField key={id} name="designFileIds" value={id} />
        ))}
        {project.items.length > 0 && (
          <Checkbox
            name="designContactsConfirmed"
            value="on"
            label={d.confirm}
            checked={confirmed}
            onChange={(event) => setConfirmed(event.currentTarget.checked)}
            error={form.errors.designContactsConfirmed}
          />
        )}
      </Section>
    </WizardFrame>
  );
}
