/**
 * Запрещённые в пользовательских текстах и документах фрагменты: заглушки и служебные пометки не должны попасть к людям
 * (требования банка к сайту мерчанта). Исключения функция не знает — их передают вызывающие (`allow` в assertNoPlaceholders),
 * например статус заявки «Черновик» — состояние, а не пометка документа.
 */
const L = String.raw`\p{L}`;
const PATTERNS: readonly RegExp[] = [
  /\[[А-Яа-яЁё][^\]]*\]/u, // [наименование], [ИИН] — заглушка в квадратных скобках
  new RegExp(String.raw`(?<!${L})(?:черновик|проект|рабочая редакция)(?!${L})`, "iu"), // пометка документа
  /требует юридической проверки/iu,
  new RegExp(String.raw`(?<!${L})демо(?!${L})`, "iu"), // «демо», «демо-режим»
  new RegExp(String.raw`(?<!${L})тест${L}*`, "iu"), // «тест», «тестовый», «тестирование»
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

/** Бросает с перечнем всех текстов, в которых есть заглушки; `allow` — точные строки, которым это разрешено. */
export function assertNoPlaceholders(texts: Iterable<string>, allow: ReadonlySet<string> = new Set()): void {
  const bad: string[] = [];
  for (const text of texts) {
    if (allow.has(text)) continue;
    const found = findPlaceholders(text);
    if (found.length > 0) bad.push(`«${text}» — ${found.map((f) => `«${f}»`).join(", ")}`);
  }
  if (bad.length > 0) throw new Error(`Заглушки в текстах:\n  ${bad.join("\n  ")}`);
}
