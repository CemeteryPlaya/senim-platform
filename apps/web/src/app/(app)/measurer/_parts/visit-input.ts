import type { z } from "zod";
import type { completeSiteMeasurementSchema } from "@/modules/requests/client";

// Вход формы замера (чистые функции, без React): поля формы → вход `completeSiteMeasurement` модуля requests (та же
// схема, что у действия, проверяет его в браузере до подтверждения и на сервере).

/** Размер из поля формы (скрытое поле `LengthField`: целые сантиметры или текст как набран): пусто — `null`, иначе число. */
export function centimeters(raw: FormDataEntryValue | null): number | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  // Не число («abc») даёт NaN — схема модуля ответит ошибкой у поля.
  return value === "" ? null : Number(value.replace(",", "."));
}

/** Сырой вход из полей формы: размеры, заметки и id загруженных фото — как в форме v1. */
export function visitInput(siteMeasurementId: string, form: FormData, photoFileIds: readonly string[]) {
  const notes = form.get("notes");
  return {
    siteMeasurementId,
    widthCm: centimeters(form.get("widthCm")),
    heightCm: centimeters(form.get("heightCm")),
    depthCm: centimeters(form.get("depthCm")),
    notes: typeof notes === "string" ? notes : "",
    photoFileIds: [...photoFileIds],
  };
}

/** Первое сообщение по каждому полю из ошибок схемы (`widthCm`, `notes`, `photoFileIds`…) — для `reject` формы. */
export function firstErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

export type VisitInput = z.output<typeof completeSiteMeasurementSchema>;
