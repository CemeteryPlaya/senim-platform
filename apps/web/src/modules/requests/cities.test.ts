import { describe, expect, it } from "vitest";
import { SUGGESTED_CITIES } from "./cities";
import { mockGeocoder } from "./geocoder";

const geocode = (city: string) => mockGeocoder.geocode({ city, address: "" });

describe("города-подсказки", () => {
  it("три крупнейших города, затем центры областей по алфавиту", () => {
    expect(SUGGESTED_CITIES).toHaveLength(20);
    expect(SUGGESTED_CITIES.slice(0, 3)).toEqual(["Алматы", "Астана", "Шымкент"]);
    const centers = SUGGESTED_CITIES.slice(3);
    expect(centers).toEqual([...centers].sort((a, b) => a.localeCompare(b, "ru")));
    for (const city of ["Костанай", "Усть-Каменогорск", "Конаев"]) expect(centers).toContain(city);
  });

  it("каждый узнаёт геокодер, и точки разные — внутри страны (список не разошёлся с центрами в platform/city)", async () => {
    const points = new Set<string>();
    for (const city of SUGGESTED_CITIES) {
      const point = await geocode(city);
      expect(point, city).not.toBeNull();
      // Широта и долгота Казахстана: перепутанные местами числа сюда не попадут.
      expect(point!.lat, city).toBeGreaterThan(40.5);
      expect(point!.lat, city).toBeLessThan(55.5);
      expect(point!.lng, city).toBeGreaterThan(46.4);
      expect(point!.lng, city).toBeLessThan(87.4);
      points.add(`${point!.lat}:${point!.lng}`);
    }
    expect(points.size).toBe(SUGGESTED_CITIES.length);
  });

  it("названия без лишних пробелов и повторов", () => {
    expect(new Set(SUGGESTED_CITIES).size).toBe(SUGGESTED_CITIES.length);
    for (const city of SUGGESTED_CITIES) expect(city).toBe(city.trim());
  });
});
