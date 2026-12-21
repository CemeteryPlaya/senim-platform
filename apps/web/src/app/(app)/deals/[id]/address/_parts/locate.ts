import { GeolocationError, requestLocation, type RequestLocationOptions } from "@/features/delivery/request-location";
import { deal as dealApp } from "@/i18n/ru/app/deal";
import type { GeoPoint } from "@/modules/requests/client";

const t = dealApp.address;

export type LocateResult = { point: GeoPoint; accuracyM: number } | { error: string };

/**
 * «Моё местоположение» на экране адреса сделки: место устройства общим помощником (`requestLocation` — тот же, что у сдачи работы:
 * https, ожидание ответа на запрос разрешения, понятные коды отказа) и текст экрана v2 по коду. Свежесть — без кэша
 * браузера: человек указывает адрес, где стоит сейчас.
 */
export async function locateDevice(options: RequestLocationOptions = {}): Promise<LocateResult> {
  try {
    const fix = await requestLocation({ maxAgeMs: 0, ...options });
    return { point: { lat: fix.lat, lng: fix.lng }, accuracyM: Math.round(fix.accuracyM) };
  } catch (e) {
    return { error: e instanceof GeolocationError && e.code === "denied" ? t.pointDenied : t.pointUnavailable };
  }
}
