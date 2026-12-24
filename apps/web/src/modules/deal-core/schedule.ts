import { astanaDate } from "@/platform/astana";

/** Сроки сделки: готовность — от начала работ плюс срок по оферте, гарантия — от приёмки. Чистые функции. */

const DAY_MS = 24 * 3600 * 1000;

export type ScheduleInput = { durationDays: number; startedAt: Date | null };

/** Плановая готовность; null — мастер ещё не начал: по оферте (п. 4.1) срок идёт с начала работ, а не с оплаты. */
export function plannedReadyAt(s: ScheduleInput): Date | null {
  return s.startedAt && new Date(s.startedAt.getTime() + s.durationDays * DAY_MS);
}

/** Сколько полных дней осталось до даты (0 — сегодня или уже прошла). */
export function daysLeft(until: Date, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((until.getTime() - now.getTime()) / DAY_MS));
}

/** Сколько календарных дней Астаны прошло от `from` до `today` (`YYYY-MM-DD`); тот же день — 0. */
export function daysSince(from: Date, today: string): number {
  return (Date.parse(today) - Date.parse(astanaDate(from))) / DAY_MS;
}

/** С какого дня после оплаты молчание мастера — уже не «скоро начнёт». */
const LATE_START_DAYS = 4;

/** Мастер опаздывает с началом: оплачено `LATE_START_DAYS` дней назад или раньше, а работа не начата. Одно правило для карточки и Главной. */
export const startLate = (paidAt: Date, today: string): boolean => daysSince(paidAt, today) >= LATE_START_DAYS;

/** Срок готовности прошёл (сам день срока — ещё в срок). */
export const readyOverdue = (plannedReadyAt: Date, today: string): boolean => daysSince(plannedReadyAt, today) > 0;

/** Дата Астаны через `months` месяцев (00:00 +05:00). Такого числа в месяце нет — последний день: 31 августа + 6 → 28 февраля. */
export function addMonths(at: Date, months: number): Date {
  const [year = 1970, month = 1, day = 1] = astanaDate(at).split("-").map(Number);
  const target = month - 1 + months;
  const lastDay = new Date(Date.UTC(year, target + 1, 0)).getUTCDate();
  const date = new Date(Date.UTC(year, target, Math.min(day, lastDay))).toISOString().slice(0, 10);
  return new Date(`${date}T00:00:00.000+05:00`);
}

/**
 * До какой даты действует гарантия мастера (п. 5.1 оферты — с даты подписания акта приёмки); null — работа не принята или
 * срок ноль. Смотрим на приёмку, а не на статус: раздел по спору завершает сделку без акта, и гарантия не начиналась.
 */
export function warrantyUntil(s: { acceptedAt: Date | null; warrantyMonths: number }): Date | null {
  return s.acceptedAt && s.warrantyMonths > 0 ? addMonths(s.acceptedAt, s.warrantyMonths) : null;
}
