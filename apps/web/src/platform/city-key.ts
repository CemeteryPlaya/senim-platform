import { plainLetters } from "./plain-letters";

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

/** Название города для поиска и сравнения: без регистра, дефисов и различий казахской и русской раскладки. */
export const plainCity = (text: string): string => plainLetters(text).replace(/-/g, " ");

/** Второе название того же города — казахское или прежнее, — если оно отличается не только раскладкой. */
const SECOND_NAMES: ReadonlyMap<string, string> = new Map([
  ["караганды", "караганда"],
  ["туркистан", "туркестан"],
  ["оскемен", "усть каменогорск"],
  ["орал", "уральск"],
  ["петропавл", "петропавловск"],
  ["алма ата", "алматы"],
  ["нур султан", "астана"],
]);

/** Город, каким бы из своих названий он ни был записан: «Қарағанды» и «г. Караганда» — одно и то же. */
export function cityId(city: string): string {
  const plain = plainCity(cityKey(city));
  return SECOND_NAMES.get(plain) ?? plain;
}

/** Это разные города. Города нет у одного из двух — сравнивать не с чем. */
export function otherCity(a: string, b: string): boolean {
  const [first, second] = [cityId(a), cityId(b)];
  return first !== "" && second !== "" && first !== second;
}

/** То же, пока город ещё набирают: начало названия («Аст…») — ещё не другой город. */
export const otherCityTyped = (typed: string, master: string): boolean => otherCity(typed, master) && !plainCity(cityKey(master)).startsWith(plainCity(cityKey(typed)));

/** Настоящие города, похожие на областные: к ним исправление не подсказывается («Аральск» — не опечатка «Уральск»). */
const KNOWN_CITIES = new Set(["аральск"]);

/** Город настоящий, хотя и похож на другой. */
export const isKnownCity = (city: string): boolean => KNOWN_CITIES.has(plainCity(cityKey(city)));
