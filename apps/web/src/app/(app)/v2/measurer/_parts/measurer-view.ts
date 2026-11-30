import { formatDateTime } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import type { ChipItem } from "@/kit";
import type { listMySiteMeasurements } from "@/modules/requests";
import { to } from "../../../_shell/paths";

// Вид «Моих замеров» замерщика (чистая функция, без React и базы): разделы-чипы в адресе и строки. Тексты —
// `ru.app.measurer.list`; данные — `listMySiteMeasurements` модуля requests (тот же вызов, что в v1).

const t = ru.app.measurer.list;

export const SITE_GROUPS = ["assigned", "done"] as const;
export type SiteGroup = (typeof SITE_GROUPS)[number];

export type SiteVisit = Awaited<ReturnType<typeof listMySiteMeasurements>>[number];

export type SiteVisitRow = {
  id: string;
  href: string;
  /** «№18 · Кухня». */
  title: string;
  /** Где (адрес выезда, если модуль его отдал, иначе город) и когда назначен или выполнен. */
  meta: string[];
};

export type SiteVisitsView = {
  chips: ChipItem[];
  rows: SiteVisitRow[];
  /** `none` — замеров нет совсем, `filter` — пуст выбранный раздел, `null` — есть что показать. */
  empty: "none" | "filter" | null;
};

const groupOf = (v: Pick<SiteVisit, "status">): SiteGroup => (v.status === "DONE" ? "done" : "assigned");
const groupHref = (g: SiteGroup): string => `${to("/measurer")}?${new URLSearchParams({ show: g })}`;

/** Строка замера: заявка, место и время — назначен или выполнен. Статус строкой не пишется: его называет раздел. */
export function siteVisitRow(v: SiteVisit): SiteVisitRow {
  const when = v.status === "DONE" && v.doneAt ? t.doneAt(formatDateTime(v.doneAt)) : t.assignedAt(formatDateTime(v.assignedAt));
  return {
    id: v.id,
    href: to(`/measurer/${encodeURIComponent(v.id)}`),
    title: ru.requests.requestTitle(v.request.number, v.request.title),
    meta: [v.request.address ?? v.request.city, when],
  };
}

/**
 * Разделы «Назначены · N / Выполнены · N» (как в v1). Раздел из адреса (`?show=`); без него — назначенные, если они есть
 * или замеров нет вовсе, иначе выполненные.
 */
export function siteVisitsView(list: readonly SiteVisit[], show: string | undefined): SiteVisitsView {
  if (list.length === 0) return { chips: [], rows: [], empty: "none" };
  const count = (g: SiteGroup) => list.filter((v) => groupOf(v) === g).length;
  const group: SiteGroup = SITE_GROUPS.find((g) => g === show) ?? (count("assigned") > 0 ? "assigned" : "done");
  const rows = list.filter((v) => groupOf(v) === group).map(siteVisitRow);
  return {
    chips: SITE_GROUPS.map((g) => ({ href: groupHref(g), label: t.chip(t.chips[g], count(g)), active: g === group })),
    rows,
    empty: rows.length === 0 ? "filter" : null,
  };
}
