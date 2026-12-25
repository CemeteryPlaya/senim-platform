import { isCityCenter } from "@/platform/city";
import type { GeoPoint } from "@/platform/geo";

/**
 * Точка адреса из БД (CHECK держит «обе координаты или ни одной»). Центр города — не точка (`isCityCenter`). Отдельно от
 * `schema.ts`: схемы уходят в браузер, справочник городов там не нужен.
 */
export function pointOf(r: { addressLat: number | null; addressLng: number | null }): GeoPoint | null {
  if (r.addressLat === null || r.addressLng === null) return null;
  const point = { lat: r.addressLat, lng: r.addressLng };
  return isCityCenter(point) ? null : point;
}
