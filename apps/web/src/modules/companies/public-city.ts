import { cityCenter } from "@/platform/city";
import { maskContacts, maskIdentity } from "./mask";

/** Город из справочника скрывать незачем и нельзя: «Астана» и «Тараз» бывают и в наименовании, и именем. */
export const isKnownCity = (city: string): boolean => cityCenter(city) !== null;

/**
 * Город мастера, каким его видят другие. Поле свободное, поэтому контакты и наименование в нём скрыты — как в любом
 * публичном тексте мастера, в любом режиме показа имени.
 */
export function publicCity(p: { city: string; legalName: string }): string {
  const city = p.city.trim();
  return isKnownCity(city) ? city : maskIdentity(maskContacts(city).text, p.legalName).trim();
}
