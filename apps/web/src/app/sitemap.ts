import type { MetadataRoute } from "next";
import { env } from "@/platform/env";

/**
 * Публичные страницы без входа — то, что видит гость (спека 5.2–5.3): главная, «О сервисе», «Помощь», каталог, мастера,
 * публичная оферта и политика конфиденциальности. Страницы вошедших и вход сюда не входят. Адреса — от APP_URL.
 */
export const PUBLIC_PAGES = ["/", "/about", "/help", "/catalog", "/executors", "/offer", "/privacy"] as const;

// APP_URL читается во время запроса, а не при сборке (переменные стенда задаются при запуске).
export const dynamic = "force-dynamic";

/** /sitemap.xml (node_modules/next/dist/docs, sitemap.md). */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = new URL(env().APP_URL).origin;
  return PUBLIC_PAGES.map((page) => ({ url: new URL(page, origin).toString() }));
}
