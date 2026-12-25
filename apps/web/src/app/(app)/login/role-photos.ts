import "server-only";
import { standPhoto } from "@/platform/stand-photos";

/**
 * Фото плиток выбора роли при входе (статика стенда): покупателю — светлая кухня с островом, мастеру — детали мебели после
 * раскроя в цехе. Только сервер: страница передаёт шагу готовые адреса.
 */
export type RolePhotos = { client: string; executor: string };

export function rolePhotos(): RolePhotos {
  return { client: standPhoto("kitchen-island-light-oak").src, executor: standPhoto("process-cnc").src };
}
