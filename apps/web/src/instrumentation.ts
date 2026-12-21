/**
 * Точка сборки сервера Next (вызывается один раз при старте инстанса): проверка переменных окружения и порты модулей
 * (src/ports.ts). Неверные переменные роняют старт сервера с именами переменных, а не первый запрос.
 * Код только для Node: в Edge-окружении (proxy) регистрировать нечего.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { env } = await import("@/platform/env");
  env();
  // Ключи mTLS SIGEX проверяются при старте: не те файлы роняют сервер с именем переменной, а не первую подпись.
  // Узкого импорта нет (ESLint: снаружи модуля — только index.ts); ports.ts всё равно тянет documents.
  const { checkSignatureConfig } = await import("@/modules/documents");
  checkSignatureConfig();
  const { registerPorts } = await import("@/ports");
  registerPorts();
}
