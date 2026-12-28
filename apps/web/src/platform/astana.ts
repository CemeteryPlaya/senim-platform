/** Календарная дата по Астане (`YYYY-MM-DD`, часовой пояс `Asia/Almaty`): даты документов банка и «сегодня» экранов. */
export function astanaDate(now: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty" }).format(now);
}

/** Часовой пояс Казахстана — UTC+5 без перехода на летнее время. */
const ASTANA_OFFSET_MS = 5 * 3_600_000;

/**
 * Сегодня по Астане для экранов в браузере. Смещение постоянное, а не через `Intl`: в старых данных часовых поясов
 * Алматы — ещё UTC+6, и браузер, который давно не обновляли, ошибся бы на день.
 */
export function todayAstana(now: number = Date.now()): string {
  return new Date(now + ASTANA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Календарная дата из базы (полночь UTC) уже прошла по Астане; сегодняшняя — ещё нет. */
export function isPastDay(day: Date, today: string = todayAstana()): boolean {
  return day.toISOString().slice(0, 10) < today;
}

/** Дата через `days` дней от `from` («2026-11-16» → «2026-12-16»). */
export function addDays(from: string, days: number): string {
  const [y, m, d] = from.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days)).toISOString().slice(0, 10);
}

/** Начало календарного месяца по Астане (1-е число, 00:00 +05:00). */
export function astanaMonthStart(now: Date): Date {
  return new Date(`${astanaDate(now).slice(0, 8)}01T00:00:00.000+05:00`);
}
