import { notFound } from "next/navigation";

/**
 * Любой адрес без своей страницы. Корневой layout лежит в группе (app), поэтому без этого маршрута Next показал бы для
 * неизвестного адреса встроенную 404 без оболочки; здесь notFound() отдаёт 404 из (app)/not-found.tsx внутри оболочки.
 */
export default function Missing(): never {
  notFound();
}
