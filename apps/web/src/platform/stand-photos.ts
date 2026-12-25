import "server-only";
import { z } from "zod";
import manifestJson from "../../public/stand-photos/manifest.json";

/**
 * Временные фото мебели для стенда и показа (лицензия Unsplash): файлы лежат в public/stand-photos/,
 * описание — в manifest.json рядом. Сид кладёт их в портфолио, «Ход работ» и сдачу (провайдер static),
 * лендинг и плитки выбора берут их как обычную статику. Реальные работы партнёров заменят эти файлы.
 */

export const STAND_PHOTOS_DIR = "stand-photos";

/**
 * Для чего снимок: портфолио мастеров сида, фото отчётов и сдачи (готовая мебель — report-*, цех и монтаж — process-*), главное
 * фото лендинга (`hero` — компьютер, во всю ширину окна; `hero-phone` — телефон, рамка 4 : 5), запас для плиток. Размер
 * кадра и предел веса задаёт назначение — scripts/stand-photos.mjs.
 */
export type StandPhotoUse = "portfolio" | "report" | "hero" | "hero-phone" | "extra";

export const STAND_PHOTO_KEYS = [
  "kitchen-corner-oak", "kitchen-island-light-oak", "kitchen-neoclassic-beige", "kitchen-galley-white",
  "wardrobe-oak-mirrors", "wardrobe-white-sliding", "closet-corner-oak", "closet-bedroom-oak",
  "hallway-builtin-white", "hallway-niche-white", "kids-window-sofa", "bedroom-headboard", "tv-zone-plywood", "bathroom-walnut", "bathroom-vanity-oak",
  "office-white", "office-window-desk", "table-karagach", "shelving-oak", "dresser-oak-enamel", "dresser-white-knobs",
  "report-kitchen-white-1", "report-kitchen-white-2", "report-wardrobe-niche", "report-wardrobe-bedroom", "report-closet",
  "report-kids-green", "report-tv-white", "report-office", "report-table",
  "hero-kitchen-oak", "hero-kitchen-oak-phone",
  "process-sheets", "process-carcass", "process-cnc", "process-assembly", "process-install", "process-drawers",
] as const;
export type StandPhotoKey = (typeof STAND_PHOTO_KEYS)[number];

/**
 * Прежний ключ снимка → нынешний (замена фото 23.12.2026). База уже засеянного стенда хранит имена файлов
 * (`StoredFile.storageKey`), а обновление стенда её не пересевает: без карты старые записи показали бы битую картинку.
 * Удалить, когда все стенды пересеяны.
 */
export const RENAMED_STAND_PHOTOS: Readonly<Record<string, StandPhotoKey>> = {
  "kitchen-sage": "kitchen-corner-oak",
  "kitchen-island-oak": "kitchen-island-light-oak",
  "kitchen-neoclassic": "kitchen-neoclassic-beige",
  "kitchen-terracotta": "kitchen-galley-white",
  "wardrobe-oak": "wardrobe-oak-mirrors",
  "wardrobe-white": "wardrobe-white-sliding",
  "closet-walnut": "closet-corner-oak",
  "closet-light": "closet-bedroom-oak",
  "hallway-graphite": "hallway-builtin-white",
  "hallway-sonoma": "hallway-niche-white",
  "kids-bunk": "kids-window-sofa",
  "bedroom-beige": "bedroom-headboard",
  "tv-zone-scandi": "tv-zone-plywood",
  "office-walnut": "office-window-desk",
  "shelving-loft": "shelving-oak",
  "dresser-oak": "dresser-oak-enamel",
  "dresser-white": "dresser-white-knobs",
  "report-kitchen-1": "report-kitchen-white-1",
  "report-kitchen-2": "report-kitchen-white-2",
  "report-kitchen-3": "report-kitchen-white-1",
  "report-kitchen-4": "report-kitchen-white-2",
  "report-wardrobe-1": "report-wardrobe-niche",
  "report-wardrobe-2": "report-wardrobe-bedroom",
  "report-closet-1": "report-closet",
  "report-closet-2": "report-closet",
  "report-kids-1": "report-kids-green",
  "report-tv-1": "report-tv-white",
  "report-office-1": "report-office",
  "report-table-1": "report-table",
  "hero-kitchen-white": "hero-kitchen-oak",
  "hallway-storage": "hallway-builtin-white",
  "bathroom-vanity": "bathroom-vanity-oak",
  "dresser-retro": "dresser-oak-enamel",
  "workshop-bench": "process-assembly",
  "workshop-hall": "process-sheets",
};

/** Нынешний ключ хранилища static: прежнее имя снимка стенда меняется на новое, прочие ключи — как есть. */
export function currentStandKey(storageKey: string): string {
  const old = storageKey.match(/^stand-photos\/([a-z0-9-]+)\.webp$/)?.[1];
  const key = old && Object.hasOwn(RENAMED_STAND_PHOTOS, old) ? RENAMED_STAND_PHOTOS[old] : undefined;
  return key ? `${STAND_PHOTOS_DIR}/${key}.webp` : storageKey;
}

/** Запись манифеста: файл, тип мебели (slug справочника; для мастерской — workshop), источник и права. */
export type StandPhotoRecord = {
  key: StandPhotoKey;
  file: string;
  type: string;
  use: StandPhotoUse;
  /** Русское описание снимка для alt. */
  alt: string;
  /** Точка интереса кадра в долях ширины и высоты оригинала и увеличение (по умолчанию — центр, весь кадр). */
  crop?: { x: number; y: number; zoom?: number | undefined } | undefined;
  width: number;
  height: number;
  size: number;
  sha256: string;
  source: string;
  license: string;
  author: string;
  authorUrl: string;
  url: string;
  unsplashId: string;
  temporary: true;
};

/** Снимок для экрана: адрес статики и авторство (подпись автора — по условиям лицензии не обязательна, но данные есть). */
export type StandPhoto = StandPhotoRecord & {
  /** Адрес для next/image и <img>: статика из public/. */
  src: string;
  /** Ключ хранилища static (путь внутри public/) — им сид записывает StoredFile. */
  storageKey: string;
};

/** Манифест проверяется при загрузке модуля: испорченная запись — ошибка при старте, а не битая картинка на экране. */
const recordSchema = z.object({
  key: z.enum(STAND_PHOTO_KEYS),
  file: z.string().regex(/^[a-z0-9-]+\.webp$/),
  type: z.string().min(1),
  use: z.enum(["portfolio", "report", "hero", "hero-phone", "extra"]),
  alt: z.string().min(1),
  crop: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), zoom: z.number().min(1).max(2).optional() }).optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  source: z.string().min(1),
  license: z.string().min(1),
  author: z.string().min(1),
  authorUrl: z.url(),
  url: z.url(),
  unsplashId: z.string().min(1),
  temporary: z.literal(true),
});

const RECORDS: StandPhotoRecord[] = z.array(recordSchema).parse(manifestJson.photos);
const BY_KEY = new Map<string, StandPhoto>(
  RECORDS.map((r) => [r.key, { ...r, src: `/${STAND_PHOTOS_DIR}/${r.file}`, storageKey: `${STAND_PHOTOS_DIR}/${r.file}` }]),
);

/** Весь манифест по порядку файла. */
export const standPhotoRecords = (): readonly StandPhotoRecord[] => RECORDS;

/** Снимок по ключу; неизвестный ключ — ошибка (тест манифеста сверяет список ключей с файлом). */
export function standPhoto(key: StandPhotoKey): StandPhoto {
  const photo = BY_KEY.get(key);
  if (!photo) throw new Error(`stand photo not in manifest: ${key}`);
  return photo;
}

/** Снимки типа мебели (slug справочника: kitchen, wardrobe, walk-in-closet, hallway…), по порядку манифеста; use сужает назначение. */
export function standPhotosByType(type: string, use?: StandPhotoUse): StandPhoto[] {
  return [...BY_KEY.values()].filter((p) => p.type === type && (use === undefined || p.use === use));
}
