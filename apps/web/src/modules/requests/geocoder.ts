import "server-only";
import { z } from "zod";
import type { CurrentUser } from "@/modules/identity";
import { env } from "@/platform/env";
import { cityCenter } from "@/platform/city";
import { requireClient } from "./access";
import type { GeoPoint } from "./schema";

/**
 * Геокодер адреса заявки (решение 2.2.5): адрес → точка. Внешнего API пока нет (ключи даёт владелец), поэтому —
 * только интерфейс и мок, выбор через env GEOCODER_PROVIDER (проверен в platform/env.ts).
 * TODO(геокодер): реальный провайдер — после выбора сервиса и ключей; API не выдумываем.
 */

/** Насколько точно найдено: до дома или только город (тогда точку лучше уточнить геолокацией). */
export type GeocodePrecision = "address" | "city";
export type GeocodeResult = GeoPoint & { precision: GeocodePrecision };

export interface Geocoder {
  geocode(query: { city: string; address: string }): Promise<GeocodeResult | null>;
}

/** Мок узнаёт только город (центры — `platform/city.ts`) и честно помечает точность «город». */
export const mockGeocoder: Geocoder = {
  async geocode({ city }) {
    const center = cityCenter(city);
    return center && { ...center, precision: "city" };
  },
};

export function geocoder(): Geocoder {
  switch (env().GEOCODER_PROVIDER) {
    case "mock":
      return mockGeocoder;
  }
}

export const geocodeSchema = z.strictObject({ city: z.string().trim().min(2).max(60), address: z.string().trim().max(200) });

/** «Найти по адресу» в мастере заявки: только заказчик; адрес наружу уходит без имени и телефона. */
export async function geocodeAddress(user: CurrentUser, input: z.output<typeof geocodeSchema>): Promise<GeocodeResult | null> {
  requireClient(user);
  return geocoder().geocode(input);
}
