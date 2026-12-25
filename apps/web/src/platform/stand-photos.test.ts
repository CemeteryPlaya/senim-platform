import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { currentStandKey, RENAMED_STAND_PHOTOS, STAND_PHOTO_KEYS, standPhoto, standPhotoRecords, standPhotosByType, type StandPhotoUse } from "./stand-photos";

const DIR = path.resolve("public/stand-photos");
const KB = 1024;
/** Предел веса и размер кадра по назначению: главное фото компьютера идёт во всю ширину окна, остальное — плитки. */
const LIMITS: Record<StandPhotoUse, { bytes: number; width: number; height: number }> = {
  hero: { bytes: 420 * KB, width: 2400, height: 1600 },
  "hero-phone": { bytes: 220 * KB, width: 1200, height: 1500 },
  portfolio: { bytes: 160 * KB, width: 1200, height: 800 },
  report: { bytes: 160 * KB, width: 1200, height: 800 },
  extra: { bytes: 160 * KB, width: 1200, height: 800 },
};
const MAX_TOTAL = 6 * KB * KB;

describe("манифест временных фото стенда", () => {
  const records = standPhotoRecords();

  it("список ключей в коде совпадает с манифестом, ключи не повторяются", () => {
    expect(records.map((r) => r.key).sort()).toEqual([...STAND_PHOTO_KEYS].sort());
    expect(new Set(records.map((r) => r.file)).size).toBe(records.length);
    expect(records.length).toBeGreaterThanOrEqual(30);
    expect(records.length).toBeLessThanOrEqual(50);
  });

  it("каждый файл на месте, это WebP, размер и sha256 из манифеста верны, кадр и вес — по назначению", () => {
    for (const r of records) {
      const file = path.join(DIR, r.file);
      expect(existsSync(file), r.file).toBe(true);
      const bytes = readFileSync(file);
      expect(bytes.subarray(0, 4).toString("ascii"), r.file).toBe("RIFF");
      expect(bytes.subarray(8, 12).toString("ascii"), r.file).toBe("WEBP");
      expect(bytes.length, r.file).toBe(r.size);
      expect(createHash("sha256").update(bytes).digest("hex"), r.file).toBe(r.sha256);
      const limit = LIMITS[r.use];
      expect(bytes.length, r.file).toBeLessThanOrEqual(limit.bytes);
      expect({ width: r.width, height: r.height }, r.file).toEqual({ width: limit.width, height: limit.height });
    }
  });

  it("в папке нет лишних файлов и суммарный вес ≤ 6 МБ", () => {
    const files = readdirSync(DIR).filter((f) => f !== "manifest.json");
    expect(files.sort()).toEqual(records.map((r) => r.file).sort());
    const total = files.reduce((sum, f) => sum + statSync(path.join(DIR, f)).size, 0);
    expect(total).toBeLessThanOrEqual(MAX_TOTAL);
  });

  it("у каждого снимка лицензия, автор, ссылка на источник и отметка «временное»", () => {
    for (const r of records) {
      expect(r.temporary, r.key).toBe(true);
      expect(r.source, r.key).toBe("Unsplash");
      expect(r.license, r.key).toBe("Unsplash License");
      expect(r.author, r.key).toMatch(/^@\S+$/);
      expect(r.authorUrl, r.key).toBe(`https://unsplash.com/${r.author}`);
      expect(r.url, r.key).toMatch(/^https:\/\/unsplash\.com\/photos\/\S+$/);
      expect(r.unsplashId, r.key).toMatch(/^photo-/);
      expect(r.alt.length, r.key).toBeGreaterThan(5);
    }
  });

  it("чтение: standPhoto, список по типу", () => {
    const k = standPhoto("kitchen-corner-oak");
    expect(k).toMatchObject({ src: "/stand-photos/kitchen-corner-oak.webp", storageKey: "stand-photos/kitchen-corner-oak.webp", type: "kitchen" });
    expect(standPhotosByType("kitchen", "portfolio").map((p) => p.key)).toEqual(["kitchen-corner-oak", "kitchen-island-light-oak", "kitchen-neoclassic-beige", "kitchen-galley-white"]);
    for (const type of ["kitchen", "wardrobe", "walk-in-closet", "hallway", "bathroom"]) expect(standPhotosByType(type).length, type).toBeGreaterThanOrEqual(2);
    // «Ход работ» — процесс (цех, сборка, монтаж), а не чужая готовая мебель: снимки process-* мастерской.
    expect(standPhotosByType("workshop", "report").map((p) => p.key).every((k) => k.startsWith("process-"))).toBe(true);
    expect(standPhotosByType("workshop", "report").length).toBeGreaterThanOrEqual(4);
    expect(() => standPhoto("нет" as never)).toThrow();
  });

  it("главное фото лендинга — одно для компьютера и одно для телефона", () => {
    expect(records.filter((r) => r.use === "hero")).toHaveLength(1);
    expect(records.filter((r) => r.use === "hero-phone")).toHaveLength(1);
  });

  it("прежние ключи ведут на нынешние снимки: база засеянного стенда хранит старые имена файлов", () => {
    const keys = new Set<string>(STAND_PHOTO_KEYS);
    for (const [old, now] of Object.entries(RENAMED_STAND_PHOTOS)) {
      expect(keys.has(old), old).toBe(false);
      expect(keys.has(now), now).toBe(true);
    }
    expect(currentStandKey("stand-photos/kitchen-sage.webp")).toBe("stand-photos/kitchen-corner-oak.webp");
    expect(currentStandKey("stand-photos/kitchen-corner-oak.webp")).toBe("stand-photos/kitchen-corner-oak.webp");
    expect(currentStandKey("uploads/kitchen-sage.webp")).toBe("uploads/kitchen-sage.webp");
    expect(currentStandKey("stand-photos/toString.webp")).toBe("stand-photos/toString.webp");
  });
});
