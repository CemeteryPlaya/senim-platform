import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// В git worktree агентов node_modules — ссылка (junction) на общую папку
// основного дерева. Turbopack не выходит за корень проекта, поэтому цель
// ссылки должна быть внутри корня: корнем становится общий родитель проекта и ссылки.
// В обычной установке ничего не меняется.
function sharedRoot(): string | null {
  const local = path.join(process.cwd(), "node_modules");
  try {
    if (!lstatSync(local).isSymbolicLink()) return null;
    const target = path.dirname(realpathSync(local));
    const project = process.cwd();
    let root = target;
    while (path.relative(root, project).startsWith("..")) root = path.dirname(root);
    return root;
  } catch {
    return null;
  }
}

const root = sharedRoot();

// Заголовки безопасности для всех ответов. CSP — только frame-ancestors (защита от встраивания
// в чужой сайт): script-src и прочее не задаём, чтобы не сломать встроенные скрипты Next.
// Камера разрешена своему сайту — фото замеров и этапов снимают с телефона.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=(), usb=(), browsing-topics=()" },
  // HSTS — только в production: локально сайт работает по http.
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
];

const nextConfig: NextConfig = {
  // Образ для стенда v2 (apps/web/Dockerfile): .next/standalone — server.js и только нужные node_modules.
  output: "standalone",
  // Своя папка сборки для e2e (NEXT_DIST_DIR=.next-e2e в playwright.config.ts): блокировка `next dev`
  // берётся на папку сборки, и без этого e2e-сервер не стартует рядом с `npm run dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Показ dev-сервера на других устройствах локальной сети (телефон, планшет): Next 16 отдаёт
  // dev-ресурсы только localhost и хосту запуска. DEV_ALLOWED_ORIGINS — имена хостов или IP через
  // запятую (без схемы и порта). Действует только в `next dev`; по умолчанию пусто.
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean),
  poweredByHeader: false,
  // Новый интерфейс жил под /v2 до переключения (этап 6): старые закладки и ссылки из уже отправленных уведомлений ведут
  // на тот же экран по корневому адресу, строка запроса сохраняется (якорь браузер переносит сам). 308 — постоянная.
  // Правило целыми сегментами: /v2x не трогается; API (/api/v2/...) лежит под /api и под правило не попадает
  // (test/redirects.test.ts). Корень — отдельным правилом: `/:path*` без сегментов дал бы пустой адрес вместо «/».
  async redirects() {
    return [
      { source: "/v2", destination: "/", permanent: true },
      { source: "/v2/:path+", destination: "/:path+", permanent: true },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Заголовок из next.config побеждает заголовок обработчика, а /api/files/* отдаёт загруженные
      // файлы со своим, более строгим CSP (default-src 'none'; sandbox) — его не перетираем.
      { source: "/((?!api/files/).*)", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }] },
      // Сервис-воркер (по руководству Next по PWA): браузер всегда сверяет свежую версию, а сам воркер
      // ходит только на свой домен. Правило последнее — его CSP заменяет общий для этого пути.
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'; frame-ancestors 'none'" },
        ],
      },
    ];
  },
  // Приложение почти полностью динамическое (роль из cookie, данные из БД),
  // поэтому используем классическую модель рендеринга без Cache Components.
  cacheComponents: false,
  partialPrefetching: false,
  // Шрифты PDF читаются с диска во время запроса — без этого их нет в сборке Vercel.
  outputFileTracingIncludes: {
    "/*": ["src/modules/documents/fonts/*.ttf"],
  },
  experimental: {
    // Сборка мусора файлового кэша Turbopack (<distDir>/dev/cache/turbopack и cache/turbopack): без неё кэш `next dev` рос
    // без предела — до 15–50 ГБ. Недостижимое удаляется, корни живут 3 дня (по умолчанию). Next ≥ 16.4.
    turbopackGc: true,
    // Копия тела запроса для proxy.ts (по умолчанию 10 МБ на каждый запрос). Это не отказ, а молчаливая обрезка: маршрут
    // получит начало тела. Поэтому предел больше serverActions.bodySizeLimit; файлы идут мимо proxy.ts (его matcher).
    proxyClientMaxBodySize: "5mb",
    serverActions: {
      // фото этапов приходят как сжатые data URL
      bodySizeLimit: "4mb",
    },
  },
  turbopack: {
    ...(root ? { root } : {}),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
