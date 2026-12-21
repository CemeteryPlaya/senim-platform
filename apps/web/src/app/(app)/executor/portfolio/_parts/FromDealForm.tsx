"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { masterPortfolio } from "@/i18n/ru/app/master-portfolio";
import { ActionDock, Button, Card, Checkbox, List, ListItem, MoneyField, PhotoSlot, RadioCard, RadioGroup, Select, Stack, TextArea, TextField, toast } from "@/kit";
import type { Device } from "@/platform/device";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { LeaveGuard } from "../../../_shell/LeaveGuard";
import { createWorkFromDealAction } from "../actions";
import { DESCRIPTION_MAX, PLACE_MAX, TITLE_MAX, type FromDealWorkInput } from "./work-schema";
import { STYLE_OPTIONS, toPrice, workHref, type WorkValues } from "./work-view";

const t = masterPortfolio.fromDeal;
const w = masterPortfolio.form;
const FORM = "from-deal-form";

type Props = {
  device: Device;
  dealId: string;
  /** Итоговые фото сдачи работы этой сделки (по порядку); отмечены все. */
  photos: readonly { id: string; src: string }[];
  types: readonly { id: string; name: string }[];
  /** Тип, стиль, название и город — из заявки сделки. */
  initial: WorkValues;
};

/**
 * Форма «Работа из сделки» (v1 `FromDealForm`): какие итоговые фото показать (отметками, первое отмеченное — обложка),
 * тип и стиль (подставлены из заявки), название, описание, место (город заявки), цена «от» и «Показывать в каталоге».
 * «Добавить в портфолио» — главное действие (док на телефоне). После успеха кнопка занята до перехода на экран работы;
 * повтор и двойное нажатие дают ту же работу (у сделки одна работа — модуль companies). Ошибки — у полей.
 */
export function FromDealForm({ device, dealId, photos, types, initial }: Props) {
  const router = useRouter();
  const [selected, setSelected] = useState<readonly string[]>(() => photos.map((p) => p.id));
  const [typeId, setTypeId] = useState(initial.furnitureTypeId);
  const [style, setStyle] = useState(initial.style);
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [place, setPlace] = useState(initial.place);
  const [price, setPrice] = useState(initial.price);
  const [published, setPublished] = useState(initial.published);
  const [done, setDone] = useState(false);
  const [dirty, setDirty] = useState(false);

  const form = useActionForm(createWorkFromDealAction, {
    toInput: (): FromDealWorkInput => ({
      dealId,
      // Порядок — как на экране: первое отмеченное фото станет обложкой.
      fileIds: photos.map((p) => p.id).filter((id) => selected.includes(id)),
      furnitureTypeId: typeId,
      // Пустой выбор отклоняет схема действия: ошибка у поля.
      style: style as Exclude<WorkValues["style"], "">,
      title,
      description,
      // Не число («abc») даёт NaN — схема отвечает ошибкой у поля.
      priceFrom: toPrice(price),
      published,
      place,
    }),
    onSuccess: (data) => {
      setDone(true);
      toast(t.created);
      router.replace(workHref(data.id));
    },
  });
  const err = form.fieldErrors;
  const atField = Object.keys(err).length > 0;
  const photoSection = useRef<HTMLFieldSetElement>(null);

  // Ошибка фото — фокус на раздел фото (у него нет одного поля с aria-invalid); к полям ведёт сам useActionForm.
  useEffect(() => {
    if (err.fileIds) photoSection.current?.focus();
  }, [err]);

  function submit(event: FormEvent<HTMLFormElement>) {
    if (done) {
      event.preventDefault();
      return;
    }
    form.onSubmit(event);
  }

  const toggle = (id: string, on: boolean) => {
    setDirty(true);
    setSelected((s) => (on ? [...s, id] : s.filter((x) => x !== id)));
  };

  return (
    <>
      <Card>
        <form id={FORM} method="post" onSubmit={submit} onInput={() => setDirty(true)} noValidate>
          <Stack gap="section">
            <fieldset ref={photoSection} tabIndex={-1} className="flex min-w-0 flex-col gap-stack-group outline-none" aria-invalid={err.fileIds ? true : undefined}>
              <legend className="mb-2 text-sub font-medium text-ink">{t.photos}</legend>
              <List>
                {photos.map((photo, i) => (
                  <ListItem key={photo.id}>
                    <div className="flex items-center gap-3 py-2">
                      <div className="w-20 shrink-0">
                        <PhotoSlot src={photo.src} alt="" ratio="1/1" sizes="80px" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <Checkbox name="fileIds" value={photo.id} label={t.photoName(i + 1)} checked={selected.includes(photo.id)} onChange={(e) => toggle(photo.id, e.target.checked)} />
                      </div>
                    </div>
                  </ListItem>
                ))}
              </List>
              {err.fileIds && (
                <p role="alert" className="text-sub text-danger">
                  {err.fileIds}
                </p>
              )}
            </fieldset>

            <TextField label={t.place} name="place" value={place} onChange={(e) => setPlace(e.target.value)} maxLength={PLACE_MAX} autoComplete="off" error={err.place} />

            <Select label={w.type} name="furnitureTypeId" value={typeId} onChange={(e) => setTypeId(e.target.value)} {...(err.furnitureTypeId ? { error: err.furnitureTypeId } : {})}>
              <option value="">{w.typePlaceholder}</option>
              {types.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </Select>

            <RadioGroup legend={w.style} {...(err.style ? { error: err.style } : {})}>
              {STYLE_OPTIONS.map((option) => (
                <RadioCard key={option.value} name="style" value={option.value} label={option.label} checked={style === option.value} onChange={() => setStyle(option.value)} />
              ))}
            </RadioGroup>

            <TextField label={w.title} name="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={TITLE_MAX} autoComplete="off" error={err.title} />
            <TextArea
              label={`${w.description} (${w.optional})`}
              name="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              maxLength={DESCRIPTION_MAX}
              error={err.description}
            />
            <MoneyField
              label={`${w.price} (${w.optional})`}
              name="priceFrom"
              defaultTiyn={null}
              onValueChange={(tiyn) => setPrice(tiyn === null ? "" : (tiyn / 100n).toString())}
              error={err.priceFrom}
            />
            <Checkbox name="published" label={t.published} checked={published} onChange={(e) => setPublished(e.target.checked)} />
            <FormError error={form.error} atField={atField} />
          </Stack>
        </form>
      </Card>
      <LeaveGuard dirty={!done && dirty} device={device} />
      <ActionDock>
        <Button type="submit" form={FORM} disabled={done} pending={form.pending}>
          {t.submit}
        </Button>
      </ActionDock>
    </>
  );
}
