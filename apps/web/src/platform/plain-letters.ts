/**
 * Казахские буквы и «ё» — и похожие русские: «Қарағанды» и «Караганда», «Нұрлан» и «Нурлан» человек набирает на той
 * раскладке, что под рукой. Одна таблица для сравнения в коде и в запросе к базе (`translate`): буква заменяется буквой на
 * том же месте второй строки.
 */
export const KAZAKH_LETTERS = "қғөәұүіңһё";
export const PLAIN_LETTERS = "кгоаууинхе";

const SPECIFIC = new RegExp(`[${KAZAKH_LETTERS}]`, "g");

/** Текст без регистра и без различий казахской и русской раскладки. */
export const plainLetters = (text: string): string => text.toLowerCase().replace(SPECIFIC, (letter) => PLAIN_LETTERS.charAt(KAZAKH_LETTERS.indexOf(letter)));
