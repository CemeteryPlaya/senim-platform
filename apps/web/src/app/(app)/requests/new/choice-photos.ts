import "server-only";
import { standPhoto, type StandPhotoKey } from "@/platform/stand-photos";

/**
 * Фото плиток первого шага мастера заявки: тип мебели (slug справочника) → снимок стенда. Мебель — главный предмет кадра,
 * дневной свет, гладкие фасады: угловая кухня, шкаф-купе до потолка, гардеробная, прихожая, ванная. Типов без хорошего снимка
 * здесь нет — плитка рисуется нейтральной заливкой со значком, без подделки. Только сервер: манифест стенда не уходит
 * в клиентский пакет, страница передаёт шагу готовые адреса.
 */
const CHOICE_PHOTO_KEYS: Readonly<Record<string, StandPhotoKey>> = {
  kitchen: "kitchen-corner-oak",
  wardrobe: "wardrobe-white-sliding",
  "walk-in-closet": "closet-bedroom-oak",
  hallway: "hallway-niche-white",
  bathroom: "bathroom-walnut",
};

/** slug типа мебели → адрес снимка (`/stand-photos/<ключ>.webp`). */
export function choicePhotos(): Record<string, string> {
  return Object.fromEntries(Object.entries(CHOICE_PHOTO_KEYS).map(([slug, key]) => [slug, standPhoto(key).src]));
}
