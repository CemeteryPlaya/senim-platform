import type { MetadataRoute } from "next";
import { env, type Env } from "@/platform/env";

/**
 * Закрыто от поисковиков на боевом сайте: кабинеты вошедших (без входа они переадресуют на вход — в индексе им делать
 * нечего), вход и анкета, служебные адреса, API и документы по ссылке-токену (`/d/<token>` — у страницы и так noindex,
 * но токен не должен попадать к обходчику). Публичные страницы (`PUBLIC_PAGES` в sitemap.ts, каталог, мастера) открыты.
 * `/landing` — тот же экран, что главная гостя (ссылка названия продукта у вошедшего): дубль главной в индекс не идёт.
 * robots.txt — просьба к обходчикам, а не защита: права проверяет каждый обработчик.
 */
export const DISALLOWED = [
  "/api/",
  "/d/",
  "/login",
  "/register",
  "/welcome",
  "/consent",
  "/email",
  "/switch-role",
  "/requests",
  "/deals",
  "/chats",
  "/notifications",
  "/profile",
  "/executor/",
  "/measurer",
  "/operator",
  "/admin",
  "/ui-kit",
  "/landing",
] as const;

// APP_URL и APP_ENV читаются во время запроса, а не при сборке (переменные стенда задаются при запуске), как в sitemap.ts.
export const dynamic = "force-dynamic";

/**
 * Правила для контура: стенды (dev, staging) закрыты целиком — открытый стенд (`STAND_OPEN`) не должен попасть в поиск;
 * prod — публичные страницы открыты, кабинеты и служебное закрыты. Карта сайта — абсолютным адресом от APP_URL.
 */
export function robotsFor(source: Pick<Env, "APP_ENV" | "APP_URL">): MetadataRoute.Robots {
  const sitemap = new URL("/sitemap.xml", new URL(source.APP_URL).origin).toString();
  if (source.APP_ENV !== "prod") return { rules: { userAgent: "*", disallow: "/" }, sitemap };
  return { rules: { userAgent: "*", allow: "/", disallow: [...DISALLOWED] }, sitemap };
}

/** /robots.txt (node_modules/next/dist/docs, robots.md). */
export default function robots(): MetadataRoute.Robots {
  return robotsFor(env());
}
