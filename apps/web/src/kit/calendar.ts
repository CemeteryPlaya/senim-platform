import { kit } from "@/i18n/ru/app/kit";
import { addDays } from "@/platform/astana";

/*
 * Календарь поля даты: чистые функции над днём — строкой `YYYY-MM-DD`. Часового пояса у дня нет: арифметика — в UTC, а
 * порядок строк совпадает с порядком дат, поэтому границы сравниваются как строки.
 */

const t = kit.calendar;

/** Месяц: 1…12. */
export type Month = { year: number; month: number };

const KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"] as const;
export type CalendarKey = (typeof KEYS)[number];

/** Клавиша движения по сетке; остальные календарь не трогает. */
export const calendarKey = (key: string): CalendarKey | undefined => KEYS.find((known) => known === key);

const dayOf = ({ year, month }: Month, day: number): string => `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

const daysIn = ({ year, month }: Month): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** День недели от понедельника: 0…6. */
const weekdayOf = (day: string): number => (new Date(day).getUTCDay() + 6) % 7;

/** Настоящая дата в строгом виде или `null`: «2027-2-3» и «2027-02-30» — нет. */
export function parseDay(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value ? value : null;
}

export function monthOf(day: string): Month {
  return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) };
}

export function shiftMonth({ year, month }: Month, by: number): Month {
  const index = year * 12 + month - 1 + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** Сетка месяца: всегда 6 недель по 7 дней, понедельник первый; дни соседних месяцев — `null`. */
export function monthGrid(month: Month): (string | null)[][] {
  const lead = weekdayOf(dayOf(month, 1));
  const last = daysIn(month);
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, column) => {
      const day = week * 7 + column - lead + 1;
      return day >= 1 && day <= last ? dayOf(month, day) : null;
    }),
  );
}

export function clampDay(day: string, min?: string, max?: string): string {
  if (min && day < min) return min;
  if (max && day > max) return max;
  return day;
}

const DAYS: Partial<Record<CalendarKey, number>> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** Куда ведёт клавиша из дня `day`; `shift` с PageUp и PageDown — год. Движение упирается в границы. */
export function moveDay(day: string, key: CalendarKey, shift: boolean, min?: string, max?: string): string {
  if (key === "PageUp" || key === "PageDown") {
    const to = shiftMonth(monthOf(day), (key === "PageUp" ? -1 : 1) * (shift ? 12 : 1));
    return clampDay(dayOf(to, Math.min(Number(day.slice(8)), daysIn(to))), min, max);
  }
  const weekday = weekdayOf(day);
  const by = key === "Home" ? -weekday : key === "End" ? 6 - weekday : (DAYS[key] ?? 0);
  return clampDay(addDays(day, by), min, max);
}

/** «15 января 2027». */
export function formatDay(day: string): string {
  const { year, month } = monthOf(day);
  return `${Number(day.slice(8))} ${t.monthsOf[month - 1]} ${year}`;
}

/** «15 января 2027, пятница» — имя дня для диктора. */
export function formatDayFull(day: string): string {
  return `${formatDay(day)}, ${t.weekdays[weekdayOf(day)]}`;
}

/** «Январь 2027». */
export function formatMonth({ year, month }: Month): string {
  return `${t.months[month - 1]} ${year}`;
}
