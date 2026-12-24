import { describe, expect, it } from "vitest";
import { isCityName } from "./city-name";

describe("isCityName", () => {
  it.each(["Алматы", "Усть-Каменогорск", "г. Алматы", "с. Жана-Арка", "Конаев (Капшагай)", "Өскемен", "Алматы, Каскелен", "Кос’ Шы", ""])("название: %s", (city) => {
    expect(isCityName(city)).toBe(true);
  });

  it.each(["Алматы 8 701 234 56 78", "Алматы ٨٧٠١", "dala@mail.kz", "t.me/dala", "Алматы @dala", "Алматы, мкр 12", "wa.me/77012345678"])("не название: %s", (city) => {
    expect(isCityName(city)).toBe(false);
  });
});
