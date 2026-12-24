import { cityCenter } from "@/platform/city";
import { maskPublicText, type ExecutorNameSource } from "./mask";

/** Город из справочника скрывать незачем и нельзя: «Астана» и «Тараз» бывают и в наименовании, и именем. */
export const isKnownCity = (city: string): boolean => cityCenter(city) !== null;

/**
 * Город мастера, каким его видят другие. Поле свободное, поэтому контакты, наименование и ФИО в нём скрыты — тем же
 * правилом, что в любом публичном тексте мастера, в любом режиме показа имени. ФИО может появиться в профиле позже города
 * (личность записывают при оферте) — одной проверки при сохранении мало.
 */
export function publicCity(p: ExecutorNameSource & { city: string }): string {
  const city = p.city.trim();
  return isKnownCity(city) ? city : maskPublicText(city, p).text.trim();
}
