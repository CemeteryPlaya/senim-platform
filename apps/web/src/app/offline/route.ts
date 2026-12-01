import { ru } from "@/i18n/ru";
import { TOKENS } from "@/kit/tokens";

const t = ru.pwa.offline;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Переменные цвета одной темы из TOKENS — те же роли, что у приложения. */
const themeVars = (theme: "light" | "dark") => {
  const k = TOKENS[theme];
  return `--canvas: ${k.canvas}; --surface: ${k.surface}; --ink: ${k.ink}; --muted: ${k.muted}; --action: ${k.action}; --on-action: ${k["on-action"]}; --focus: ${k.focus};`;
};

/**
 * Вид нового интерфейса (v2, аудит поведения B-6): тёплый фон и карточка, графитовая главная кнопка (радиус 16 px, 52 px,
 * вес 600), заголовок 22 px / 600, текст 17 px; светлая и тёмная тема по настройке системы (кука темы офлайн не читается —
 * страница общая и лежит в кэше без cookies). Шрифт — системный: веб-шрифт без сети не загрузить.
 */
function page(): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="${TOKENS.light.canvas}">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${TOKENS.dark.canvas}">
<title>${escapeHtml(t.title)} — ${escapeHtml(ru.common.brand)}</title>
<style>
  :root { ${themeVars("light")} color-scheme: light dark; }
  @media (prefers-color-scheme: dark) { :root { ${themeVars("dark")} } }
  body { margin: 0; min-height: 100dvh; box-sizing: border-box; display: flex; align-items: center; justify-content: center;
    padding: max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right)) max(1rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
    background: var(--canvas); color: var(--ink); -webkit-font-smoothing: antialiased;
    font: 400 17px/1.47 -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, system-ui, sans-serif; }
  main { width: 100%; max-width: 35rem; box-sizing: border-box; padding: 24px; background: var(--surface); border-radius: 20px; }
  h1 { margin: 0 0 8px; font-size: 22px; line-height: 1.27; font-weight: 600; letter-spacing: -0.01em; }
  p { margin: 0 0 24px; color: var(--muted); }
  button { display: block; width: 100%; min-height: 52px; padding: 0 24px; border: 0; border-radius: 16px;
    background: var(--action); color: var(--on-action); font: inherit; font-weight: 600; cursor: pointer;
    -webkit-tap-highlight-color: transparent; user-select: none; }
  button:active { transform: scale(0.97); }
  button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { button:active { transform: none; } }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(t.title)}</h1>
  <p>${escapeHtml(t.text)}</p>
  <button type="button" onclick="location.reload()">${escapeHtml(t.retry)}</button>
</main>
</body>
</html>`;
}

/**
 * Страница «Нет связи» для сервис-воркера (public/sw.js): он сохраняет её при установке и показывает, когда переход по сайту
 * не удался без сети. Самодостаточный HTML без скриптов и стилей сборки — офлайн их не загрузить. Ничего приватного: ни
 * сессии, ни данных, поэтому без входа и без пароля стенда (stand-gate). Входа нет: параметры адреса (`?v=2` у воркеров,
 * установленных до переключения) не читаются, ответ один (zod-схема и requireUser не нужны).
 */
export function GET() {
  return new Response(page(), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" } });
}
