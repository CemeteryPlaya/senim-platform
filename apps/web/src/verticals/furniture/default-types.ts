import type { Tx } from "@/platform/db";
import { DEFAULT_FURNITURE_TYPES } from "./catalog";

/**
 * Стартовый справочник типов мебели: одинаково у сида стенда и у новой боевой базы (instrumentation.ts, вместе с меткой
 * режима). Дальше его ведёт оператор.
 */
export async function createDefaultFurnitureTypes(tx: Tx): Promise<void> {
  await tx.furnitureType.createMany({ data: DEFAULT_FURNITURE_TYPES.map(({ slug, name }, sortOrder) => ({ slug, name, sortOrder })) });
}
