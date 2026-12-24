import "server-only";
import type { GeoPoint } from "./geo";

/**
 * Города: центры и правила «город и адрес». Чистые функции без ввода-вывода. Только сервер: экрану нужны готовые строка и точка,
 * а не таблица городов в браузере. Названия здесь — ключи для сравнения, а не тексты интерфейса.
 */

/**
 * Центры городов из `modules/requests/cities.ts` (примерно). Это не адрес дома: такую точку ставил геокодер, который знает
 * только города, и по ней сдача работы ложно попадала в «дальше 500 м».
 */
const CITY_CENTERS: ReadonlyMap<string, GeoPoint> = new Map([
  ["алматы", { lat: 43.2383, lng: 76.9454 }],
  ["астана", { lat: 51.1282, lng: 71.4305 }],
  ["шымкент", { lat: 42.3417, lng: 69.5901 }],
  ["актау", { lat: 43.65, lng: 51.1667 }],
  ["актобе", { lat: 50.2839, lng: 57.167 }],
  ["атырау", { lat: 47.0945, lng: 51.9238 }],
  ["жезказган", { lat: 47.7833, lng: 67.7 }],
  ["караганда", { lat: 49.8047, lng: 73.1094 }],
  ["кокшетау", { lat: 53.2833, lng: 69.3833 }],
  ["конаев", { lat: 43.8667, lng: 77.0667 }],
  ["костанай", { lat: 53.2144, lng: 63.6246 }],
  ["кызылорда", { lat: 44.8488, lng: 65.4823 }],
  ["павлодар", { lat: 52.2873, lng: 76.9674 }],
  ["петропавловск", { lat: 54.8753, lng: 69.162 }],
  ["семей", { lat: 50.4111, lng: 80.2275 }],
  ["талдыкорган", { lat: 45.0156, lng: 78.3739 }],
  ["тараз", { lat: 42.9, lng: 71.3667 }],
  ["туркестан", { lat: 43.2973, lng: 68.2517 }],
  ["уральск", { lat: 51.2333, lng: 51.3667 }],
  ["усть-каменогорск", { lat: 49.9481, lng: 82.6275 }],
]);

/** Название города для сравнения: без «г.» и «город» впереди, лишних пробелов и регистра, «ё» = «е». Годится и для адреса. */
export function cityKey(city: string): string {
  return city.trim().toLowerCase().replace(/ё/g, "е").replace(/^(?:г\.\s*|г\s+|город\s+)/, "");
}

/** Центр города из справочника; незнакомый город — null. */
export function cityCenter(city: string): GeoPoint | null {
  return CITY_CENTERS.get(cityKey(city)) ?? null;
}

/** Точка — центр города, а не дом. Сравнение точное: радиус захватил бы настоящие адреса в центре. */
export function isCityCenter(point: GeoPoint): boolean {
  return [...CITY_CENTERS.values()].some((c) => c.lat === point.lat && c.lng === point.lng);
}

/** Адрес уже начинается с города («Астана, ул. …», «г. Астана»): рядом с ним город повторился бы. */
export function addressHasCity(city: string, address: string | null): boolean {
  const c = cityKey(city);
  const a = cityKey(address ?? "");
  return c !== "" && a.startsWith(c) && !/^\p{L}/u.test(a.slice(c.length));
}

/** Запрос карты: «город, адрес» — без города карта ищет дом по всей стране. На экране адрес остаётся как есть. */
export function mapQuery(city: string | null, address: string): string {
  return city?.trim() && !addressHasCity(city, address) ? `${city.trim()}, ${address}` : address;
}
