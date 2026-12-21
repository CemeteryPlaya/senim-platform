/**
 * Точка сборки сервера Next (вызывается один раз при старте инстанса): проверка переменных окружения, режима базы и
 * порты модулей (src/ports.ts). Неверные переменные или чужая база завершают процесс с причиной в журнале (platform/startup.ts),
 * а не роняют первый запрос. Код только для Node: в Edge-окружении (proxy) регистрировать нечего. При сборке (next build)
 * Next не вызывает register(): база ей не нужна.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { env } = await import("@/platform/env");
    env();
    // Ключи mTLS SIGEX проверяются при старте: не те файлы останавливают сервер с именем переменной, а не первую подпись.
    // Узкого импорта нет (ESLint: снаружи модуля — только index.ts); ports.ts всё равно тянет documents.
    const { checkSignatureConfig } = await import("@/modules/documents");
    checkSignatureConfig();
    // Режим закреплён в базе: стенд не стартует на боевой базе, prod — на базе стенда. База не ответила — тоже отказ.
    // Сида в prod нет: новая боевая база получает типы мебели вместе с меткой режима.
    const { assertDeploymentMode } = await import("@/platform/deployment-mode");
    const { createDefaultFurnitureTypes } = await import("@/verticals/furniture/default-types");
    await assertDeploymentMode(env().APP_ENV, createDefaultFurnitureTypes);
    const { registerPorts } = await import("@/ports");
    registerPorts();
  } catch (error) {
    const { refuseStart } = await import("@/platform/startup");
    refuseStart(error);
  }
}
