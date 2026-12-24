/**
 * Название города для сравнения: без «г.» и «город» впереди, лишних пробелов и регистра, «ё» = «е». Годится и для адреса.
 * Чистая функция: город сравнивают и сервер (`city.ts`, лента мастера), и форма заявки в браузере.
 */
export function cityKey(city: string): string {
  return city
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/^(?:г\. ?|г |город )/, "");
}

/** Введён другой город, чем у мастера. Недописанное название его города («Аст…») — ещё не другой город. */
export function otherCity(typed: string, master: string): boolean {
  const word = cityKey(typed);
  const own = cityKey(master);
  return word !== "" && own !== "" && !own.startsWith(word);
}

/** Казахские буквы и «ё» — к похожим русским: «Қарағанды» и «Караганда» отличаются на одну букву, а не на три. */
const PLAIN_LETTERS: Record<string, string> = { қ: "к", ғ: "г", ө: "о", ә: "а", ұ: "у", ү: "у", і: "и", ң: "н", һ: "х", ё: "е" };

/** Название города для поиска и сравнения: без регистра, дефисов и различий казахской и русской раскладки. */
export const plainCity = (text: string): string => text.toLowerCase().replace(/[қғөәұүіңһё]/g, (letter) => PLAIN_LETTERS[letter] ?? letter).replace(/-/g, " ");

/** Настоящие города, похожие на областные: к ним исправление не подсказывается («Аральск» — не опечатка «Уральск»). */
const KNOWN_CITIES = new Set(["аральск"]);

/** Город настоящий, хотя и похож на другой. */
export const isKnownCity = (city: string): boolean => KNOWN_CITIES.has(plainCity(cityKey(city)));
