import { logger } from "./logger";

/**
 * Отказ старта: причина — в журнал, процесс — с кодом 1. Одной ошибки из register() мало: в production Next 16 только пишет её
 * и живёт дальше, отвечая 500 на любой запрос до ручного перезапуска (next-server.js, «Failed to prepare server»).
 * Завершённый процесс контейнер поднимает снова — так проходит и временная недоступность базы.
 */
export function refuseStart(error: unknown): never {
  logger.error("startup.refused", { error });
  process.exit(1);
}
