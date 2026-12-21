/** ФИО как в удостоверении личности: пробелы схлопнуты, не короче 5 символов, хотя бы фамилия и имя. */
export function normalizeFullName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function isValidFullName(value: string): boolean {
  const name = normalizeFullName(value);
  return name.length >= 5 && name.length <= 120 && name.includes(" ");
}

/** «айгерим», «АЙГЕРИМ» → «Айгерим»; дефисные части — каждая отдельно. */
function capitalized(word: string): string {
  return word
    .split("-")
    .map((part) => {
      const [first = "", ...rest] = Array.from(part);
      const tail = rest.join("");
      return first.toLocaleUpperCase("ru") + (part === part.toLocaleUpperCase("ru") ? tail.toLocaleLowerCase("ru") : tail);
    })
    .join("-");
}

/**
 * Имя из ФИО «Фамилия Имя Отчество» (так его просит анкета) для публичной подписи: второе слово; одно слово — оно же;
 * ФИО нет — пустая строка.
 */
export function givenNameOf(fullName: string | null | undefined): string {
  const words = normalizeFullName(fullName ?? "").split(" ").filter(Boolean);
  const name = words[1] ?? words[0];
  return name ? capitalized(name) : "";
}

/** Подпись человека на публичной странице: имя («Айгерим») или инициал («А.»); ФИО нет — пустая строка. */
export function publicSignatureOf(fullName: string | null | undefined, kind: "NAME" | "INITIAL"): string {
  const name = givenNameOf(fullName);
  if (!name || kind === "NAME") return name;
  return `${Array.from(name)[0]}.`;
}

/**
 * Имя для обращения из ФИО «Фамилия Имя Отчество» (как в удостоверении, так просит анкета): второе слово — только когда
 * слов ровно три. Другое число слов — имени нет (порядок не угадать: «Имя Фамилия» и «Фамилия Имя» не отличить). Слова
 * ЗАГЛАВНЫМИ приводятся к «Имя»; дефисные части — каждая отдельно. Основа `nameOf` (display-name.ts).
 */
export function firstName(fullName: string | null): string | null {
  const words = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  const name = words.length === 3 ? words[1] : undefined;
  if (!name) return null;
  return name
    .split("-")
    .map((part) => (part === part.toUpperCase() ? part.charAt(0) + part.slice(1).toLowerCase() : part))
    .join("-");
}

/**
 * Имя человека для оператора (очереди, карточки сделок и споров): ФИО, как записано в identity; нет ФИО — имя для обращения;
 * нет ничего — `null` (экран пишет «не указано»). Только для экранов сотрудников: юридические места берут одно ФИО.
 */
export function operatorNameOf(person: { fullName: string | null; displayName: string | null }): string | null {
  return person.fullName || person.displayName || null;
}
