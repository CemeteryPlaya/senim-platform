import { describe, expect, it } from "vitest";
import { addressHasCity, cityCenter, isCityCenter, mapQuery } from "./city";
import { cityKey } from "./city-key";

/** Байтерек: дом в центре Астаны, но не сама точка «центр города». */
const BAITEREK = { lat: 51.128207, lng: 71.430411 };

describe("города: центр города — не адрес дома", () => {
  it("название сравнивается без регистра и пробелов, «ё» = «е»; незнакомый город — null", () => {
    expect(cityKey("  Усть-Каменогорск ")).toBe("усть-каменогорск");
    expect(cityKey("Орёл")).toBe(cityKey("орел"));
    for (const city of ["г. Алматы", "г.Алматы", "Г Алматы", "город  Алматы"]) expect(cityKey(city), city).toBe("алматы");
    for (const city of ["Городец", "Гагарин"]) expect(cityKey(city)).toBe(city.toLowerCase());
    expect(cityCenter("г. Алматы")).toEqual(cityCenter("Алматы"));
    expect(cityCenter(" астана ")).toEqual({ lat: 51.1282, lng: 71.4305 });
    // Имена свойств объекта — не города.
    for (const city of ["Неизвестноград", "", "constructor", "__proto__"]) expect(cityCenter(city), city).toBeNull();
  });

  it("точное совпадение с центром любого города; дом в нескольких метрах — уже адрес", () => {
    const astana = cityCenter("Астана")!;
    const almaty = cityCenter("Алматы")!;
    expect(isCityCenter(astana)).toBe(true);
    expect(isCityCenter({ ...almaty })).toBe(true);
    expect(isCityCenter(BAITEREK)).toBe(false);
    // Координаты двух разных городов — не центр.
    expect(isCityCenter({ lat: astana.lat, lng: almaty.lng })).toBe(false);
  });

  it("город в начале адреса — с «г.» и без; похожее слово городом не считается", () => {
    for (const address of ["Астана, ул. Достык, 5", "астана ул. Достык, 5", "г. Астана, ул. Достык, 5", "г.Астана, 5", "город Астана, 5"]) expect(addressHasCity("Астана", address), address).toBe(true);
    for (const address of ["ул. Достык, 5", "", null]) expect(addressHasCity("Астана", address)).toBe(false);
    expect(addressHasCity("Семей", "Семейная, 5")).toBe(false);
    expect(addressHasCity("", "ул. Достык, 5")).toBe(false);
  });

  it("запрос карты: «город, адрес»; город уже в адресе или неизвестен — адрес как есть", () => {
    expect(mapQuery("Астана", "ул. Достык, 5")).toBe("Астана, ул. Достык, 5");
    expect(mapQuery("Астана", "г. Астана, ул. Достык, 5")).toBe("г. Астана, ул. Достык, 5");
    expect(mapQuery(null, "ул. Достык, 5")).toBe("ул. Достык, 5");
    expect(mapQuery("  ", "ул. Достык, 5")).toBe("ул. Достык, 5");
  });
});
