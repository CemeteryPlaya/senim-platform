import { ru } from "@/i18n/ru";

/**
 * Знаки платёжных систем в подвале (чек-лист банка, п. 2): официальные файлы правообладателей в `public/payments/`,
 * источники — `public/payments/SOURCES.md`. Файлы не перерисовываются и не перекрашиваются; для тёмной темы — версия,
 * которую разрешает правообладатель (у Visa — белый знак, у Mastercard ID Check — негатив), у символа Mastercard — тот же
 * полноцветный файл. `width`/`height` — пропорции файла (viewBox): высоту задаёт подвал, ширина — по пропорции.
 */
export type MarkFiles = { light: string; dark: string; width: number; height: number };

/** `files: null` — файла от правообладателя ещё нет: знак не рисуется (подделок и рисованных знаков нет). */
export type PaymentMark = { id: "visa" | "mastercard" | "visa-secure" | "mastercard-id-check"; alt: string; files: MarkFiles | null };

/** Знаки приёма карт и знаки 3-D Secure — разными группами: знак 3-D Secure не знак приёма (правила Visa и Mastercard). */
export type PaymentMarks = { acceptance: readonly PaymentMark[]; secure: readonly PaymentMark[] };

const m = ru.app.shell.footer.marks;

export const PAYMENT_MARKS: PaymentMarks = {
  acceptance: [
    { id: "visa", alt: m.visa, files: { light: "/payments/visa.svg", dark: "/payments/visa-white.svg", width: 295.2, height: 144 } },
    { id: "mastercard", alt: m.mastercard, files: { light: "/payments/mastercard.svg", dark: "/payments/mastercard.svg", width: 152.4, height: 108 } },
  ],
  secure: [
    // Знак Visa Secure выдаётся только через VDAM Visa (вход для клиентов и партнёров) — файл ждём от банка или партнёра.
    { id: "visa-secure", alt: m.visaSecure, files: null },
    {
      id: "mastercard-id-check",
      alt: m.idCheck,
      files: { light: "/payments/mastercard-id-check.svg", dark: "/payments/mastercard-id-check-dark.svg", width: 504.16287, height: 144 },
    },
  ],
};

/**
 * Группа знаков 3-D Secure показывается только целиком: по правилам Visa, если на странице есть знак другой программы
 * 3-D Secure (Mastercard ID Check), знак Visa Secure обязателен и равен ему по размеру. Знаки приёма — каждый, чей файл есть.
 */
export function shownMarks(marks: PaymentMarks): PaymentMarks {
  const has = (mark: PaymentMark) => mark.files !== null;
  return { acceptance: marks.acceptance.filter(has), secure: marks.secure.every(has) ? marks.secure : [] };
}
