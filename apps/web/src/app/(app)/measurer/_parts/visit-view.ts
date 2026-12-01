import { ru } from "@/i18n/ru";
import type { SiteMeasurementView } from "@/modules/requests";
import { detailRows, type DetailRow } from "../../executor/requests/[id]/_parts/request-view";

// Вид экрана замера (чистые функции): что в заявке — теми же строками, что у мастера на экране заявки (`detailRows`), и
// итог отправленного замера. Данные — `getSiteMeasurement` модуля requests (тот же вызов, что в v1).

const t = ru.app.measurer.visit;

/**
 * Что в заявке: стиль, размеры и материалы покупателя, город, дата, пожелания и адрес выезда — если модуль его отдал (адрес
 * нужен замерщику для выезда; по ADR-016 его пишет покупатель, у заявки до сделки обычно только город). Сегмента и точки
 * модуль замерщику не отдаёт.
 */
export function visitDetails(r: SiteMeasurementView["request"]): DetailRow[] {
  return detailRows({ style: r.style, segment: null, details: r.details, city: r.city, address: r.address, location: null, wishes: r.wishes, desiredDate: r.desiredDate });
}

/** Итог отправленного замера: размеры и (если есть) заметки. */
export function doneRows(sm: Pick<SiteMeasurementView, "widthCm" | "heightCm" | "depthCm" | "notes">): { label: string; value: string }[] {
  const size = ru.requests.facts.sizeValue(sm.widthCm ?? undefined, sm.heightCm ?? undefined, sm.depthCm ?? undefined);
  return [{ label: t.sizes, value: size }, ...(sm.notes ? [{ label: t.notesDone, value: sm.notes }] : [])];
}
