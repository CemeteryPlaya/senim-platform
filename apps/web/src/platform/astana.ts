/** Календарная дата по Астане (`YYYY-MM-DD`, часовой пояс `Asia/Almaty`): даты документов банка и «сегодня» экранов. */
export function astanaDate(now: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty" }).format(now);
}

/** Начало календарного месяца по Астане (1-е число, 00:00 +05:00). */
export function astanaMonthStart(now: Date): Date {
  return new Date(`${astanaDate(now).slice(0, 8)}01T00:00:00.000+05:00`);
}
