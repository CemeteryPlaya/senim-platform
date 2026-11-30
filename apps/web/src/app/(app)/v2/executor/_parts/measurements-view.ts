import type { MeasurementStatus } from "@/generated/prisma/enums";
import { formatDateTime } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import type { ChipItem } from "@/kit";
import { kztToTiyn } from "@/modules/payments/client";
import type { listAwaitingMeasurement, MeasurementListItem } from "@/modules/requests";
import { to } from "../../../_shell/paths";

// Вид «Замеров» мастера (чистые функции, без React и базы): кому назначить выезд и выезды разделами-чипами (предстоящие,
// выполненные, без сделки и отменённые). Данные — `listAwaitingMeasurement` и `listMyMeasurements` модуля requests (те же
// вызовы, что в v1). Тексты — `ru.app.masterMeasurements`.

const t = ru.app.masterMeasurements;

export const MEASUREMENT_GROUPS = ["upcoming", "done", "other"] as const;
export type MeasurementGroup = (typeof MEASUREMENT_GROUPS)[number];
const GROUP: Record<MeasurementStatus, MeasurementGroup> = { SCHEDULED: "upcoming", DONE: "done", NO_DEAL: "other", CANCELLED: "other" };

export type AwaitingItem = Awaited<ReturnType<typeof listAwaitingMeasurement>>[number];

/** Заявка с выбранным предложением, по которой выезд ещё не назначен: назначают его на экране заявки. */
export type AwaitingRow = { id: string; title: string; href: string; address: string | null };

export type MeasurementRow = {
  id: string;
  href: string;
  title: string;
  /** Статус строкой — только в разделе «Без сделки и отменённые»: в остальных он один на весь раздел. */
  status: string | null;
  /** Когда, адрес (если модуль его отдал) и плата за выезд. */
  meta: string[];
  /** Итоговая цена после замера (модуль хранит целые тенге — здесь тиыны для `Money`), иначе `null`. */
  finalPriceTiyn: bigint | null;
  /** Плата за выезд к оплате покупателем напрямую мастеру (тиыны), иначе `null`. */
  feeTiyn: bigint | null;
};

export type MeasurementsView = {
  awaiting: AwaitingRow[];
  chips: ChipItem[];
  rows: MeasurementRow[];
  /** `none` — выездов нет совсем, `filter` — пуст выбранный раздел, `null` — есть что показать. */
  empty: "none" | "filter" | null;
};

const requestHref = (requestId: string): string => to(`/executor/requests/${encodeURIComponent(requestId)}`);
const groupHref = (g: MeasurementGroup): string => `${to("/executor/measurements")}?${new URLSearchParams({ show: g })}`;

export function awaitingRow(a: AwaitingItem): AwaitingRow {
  return { id: a.offerId, title: ru.requests.requestTitle(a.number, a.title), href: requestHref(a.requestId), address: a.address };
}

export function measurementRow(m: MeasurementListItem, group: MeasurementGroup): MeasurementRow {
  return {
    id: m.id,
    href: requestHref(m.request.id),
    title: ru.requests.requestTitle(m.request.number, m.request.title),
    status: group === "other" ? t.status[m.status] : null,
    meta: [formatDateTime(m.scheduledAt), ...(m.request.address ? [m.request.address] : [])],
    finalPriceTiyn: m.finalPrice === null ? null : kztToTiyn(m.finalPrice),
    feeTiyn: m.feeAccrued === null ? null : kztToTiyn(m.feeAccrued),
  };
}

/**
 * Раздел из адреса (`?show=`); без него — первый непустой (обычно предстоящие). Предстоящие — ближайший сверху, остальные —
 * последние сверху (модуль отдаёт поздние первыми), как в v1.
 */
export function measurementsView(awaiting: readonly AwaitingItem[], list: readonly MeasurementListItem[], show: string | undefined): MeasurementsView {
  const rows = awaiting.map(awaitingRow);
  if (list.length === 0) return { awaiting: rows, chips: [], rows: [], empty: "none" };
  const count = (g: MeasurementGroup) => list.filter((m) => GROUP[m.status] === g).length;
  const group = MEASUREMENT_GROUPS.find((g) => g === show) ?? MEASUREMENT_GROUPS.find((g) => count(g) > 0) ?? "upcoming";
  const shown = list.filter((m) => GROUP[m.status] === group);
  if (group === "upcoming") shown.reverse();
  return {
    awaiting: rows,
    chips: MEASUREMENT_GROUPS.map((g) => ({ href: groupHref(g), label: t.list.chip(t.list.chips[g], count(g)), active: g === group })),
    rows: shown.map((m) => measurementRow(m, group)),
    empty: shown.length === 0 ? "filter" : null,
  };
}
