import { safeLocalPath } from "./paths";

/**
 * Куда ведёт уведомление (список и push — одно правило): ссылка модуля (`/deals/…`, `/operator/money`) — это и есть адрес
 * экрана, для любой роли. Последняя страховка — только путь этого сайта (`safeLocalPath`): чужой адрес — главная.
 * Старые ссылки вида `/v2/…` (если такие где-то сохранились) переадресует next.config.ts. Чистая функция.
 */
export function notificationTarget(link: string): string {
  return safeLocalPath(link);
}
