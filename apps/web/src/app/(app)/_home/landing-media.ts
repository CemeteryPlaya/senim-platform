import "server-only";
import screensJson from "../../../../public/app-screens/manifest.json";
import type { Device } from "@/platform/device";
import { standPhoto, type StandPhotoKey } from "@/platform/stand-photos";
import { DEFAULT_FURNITURE_TYPES } from "@/verticals/furniture";
import { to } from "../_shell/paths";

/**
 * Картинки лендинга гостя. Фото мебели — из манифеста стенда (временные, лицензия Unsplash: заменятся работами
 * партнёров одним шагом в манифесте); снимки наших экранов — из public/app-screens/manifest.json (временные, пересъёмка
 * после пересмотра вида). Клиентским компонентам отдаются только src, размеры и alt.
 */

/** Картинка для next/image: адрес статики и размеры (без сдвига раскладки). */
export type LandingImage = { src: string; width: number; height: number; alt: string };

/** Плитка ленты работ: фото, тип мебели и ссылка в каталог с этим типом. */
export type WorkTile = { key: string; image: LandingImage; title: string; href: string };

/** Один кадр в двух размерах: на компьютере фото во всю ширину окна, на телефоне — в рамке 4 : 5. */
const HERO_KEYS: Readonly<Record<Device, StandPhotoKey>> = { desktop: "hero-kitchen-oak", mobile: "hero-kitchen-oak-phone" };

/** Лента работ: лучшие кадры по разным типам мебели (отчёт V3, «Лучшие кадры»). */
const WORK_KEYS: readonly StandPhotoKey[] = [
  "kitchen-island-light-oak",
  "bedroom-headboard",
  "kids-window-sofa",
  "office-white",
  "bathroom-walnut",
  "tv-zone-plywood",
  "shelving-oak",
  "kitchen-neoclassic-beige",
];

const TYPE_NAMES = new Map<string, string>(DEFAULT_FURNITURE_TYPES.map((t) => [t.slug, t.name]));

/**
 * Фото первого экрана — без подписи: стоковое фото не выдаём за работу конкретного мастера в конкретном городе, а пометка
 * «для примера» — заглушка, которой на рабочем сайте нет (требования банка, п. 7).
 */
export function heroPhoto(device: Device): LandingImage {
  const p = standPhoto(HERO_KEYS[device]);
  return { src: p.src, width: p.width, height: p.height, alt: p.alt };
}

export function workTiles(): WorkTile[] {
  return WORK_KEYS.map((key) => {
    const p = standPhoto(key);
    return {
      key,
      image: { src: p.src, width: p.width, height: p.height, alt: p.alt },
      title: TYPE_NAMES.get(p.type) ?? p.alt,
      href: to(`/catalog?type=${p.type}`),
    };
  });
}

/** Снимки экранов к шагам «Как это работает» — по порядку шагов; alt — из текстов шагов. */
export function stepScreens(alts: readonly string[]): LandingImage[] {
  return screensJson.screens.map((s, i) => ({ src: `/app-screens/${s.file}`, width: s.width, height: s.height, alt: alts[i] ?? "" }));
}
