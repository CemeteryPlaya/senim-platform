/**
 * Запрещённые в пользовательских текстах и документах фрагменты: заглушки и служебные пометки не должны попасть к людям
 * (требования банка к сайту мерчанта). Исключения функция не знает — их передают вызывающие (`allow` в assertNoPlaceholders),
 * например статус заявки «Черновик» — состояние, а не пометка документа.
 */
const L = String.raw`\p{L}`;
/** Начало слова: не после буквы и не после дефиса («дизайн-проект» — не пометка документа). */
const START = String.raw`(?<![${L}-])`;
/** «проект»/«черновик» в любом падеже. */
const MARK = String.raw`(?:проект|черновик)(?:а|у|ом|е)?`;
/**
 * Документ, к которому относится пометка: договор, оферта, документ, политика, согласие, соглашение, расписка; «акт» — отдельно,
 * чтобы не ловить «актуальный».
 */
const DOC = String.raw`(?:(?:договор|оферт|документ|политик|согласи|соглашени|расписк)${L}*|акт(?:а|у|ом|е|ы|ов)?(?!${L}))`;

const PATTERNS: readonly RegExp[] = [
  /\[[А-Яа-яЁё][^\]]*\]/u, // [наименование], [ИИН] — заглушка в квадратных скобках
  // Пометка документа: «Проекта договора», «Черновик согласия». «Опишите проект кухни», «дизайн-проект» — обычные слова.
  new RegExp(String.raw`${START}${MARK}\s+${DOC}`, "iu"),
  new RegExp(String.raw`\(\s*${MARK}\s*\)`, "iu"), // «(проект)»
  new RegExp(String.raw`^\s*${MARK}\s*$`, "iu"), // вся строка — «ПРОЕКТ»; статус «Черновик» — состояние, его разрешает allow
  new RegExp(String.raw`${START}рабоч${L}+\s+редакци${L}*`, "iu"), // «рабочая редакция» в любой форме
  /требует юридической проверки/iu,
  new RegExp(String.raw`${START}демо(?!${L})`, "iu"), // «демо», «демо-режим»
  new RegExp(String.raw`${START}тест${L}*`, "iu"), // «тест», «тестовый», «тестирование»
  /lorem/i,
  new RegExp(String.raw`(?<![${L}\p{N}_])(?:null|undefined)(?![${L}\p{N}_])`, "iu"), // утёкшее значение
];

/** Найденные запрещённые фрагменты текста (в порядке шаблонов); пусто — текст чистый. */
export function findPlaceholders(text: string): string[] {
  const found: string[] = [];
  for (const pattern of PATTERNS) {
    const m = pattern.exec(text);
    if (m) found.push(m[0]);
  }
  return found;
}

/**
 * Бросает с перечнем всех текстов, в которых есть заглушки. `allow` — точные строки или регулярки (чтобы разрешить
 * фрагмент, а не копию строки целиком).
 */
export function assertNoPlaceholders(texts: Iterable<string>, allow: ReadonlyArray<string | RegExp> = []): void {
  const bad: string[] = [];
  for (const text of texts) {
    if (allow.some((a) => (typeof a === "string" ? a === text : a.test(text)))) continue;
    const found = findPlaceholders(text);
    if (found.length > 0) bad.push(`«${text}» — ${found.map((f) => `«${f}»`).join(", ")}`);
  }
  if (bad.length > 0) throw new Error(`Заглушки в текстах:\n  ${bad.join("\n  ")}`);
}
