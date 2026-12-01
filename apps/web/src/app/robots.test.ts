import { afterEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/platform/env";
import robots, { DISALLOWED, robotsFor } from "./robots";
import { PUBLIC_PAGES } from "./sitemap";

/** Вход по префиксу, как у обходчика: путь закрыт, если начинается с одного из Disallow. */
const blocked = (path: string) => DISALLOWED.some((rule) => path.startsWith(rule));

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("robots.txt", () => {
  it("prod: публичные страницы открыты, карта сайта — абсолютным адресом от APP_URL", () => {
    const out = robotsFor({ APP_ENV: "prod", APP_URL: "https://senim.example/some/path" });
    expect(out.sitemap).toBe("https://senim.example/sitemap.xml");
    expect(out.rules).toEqual({ userAgent: "*", allow: "/", disallow: [...DISALLOWED] });
    for (const page of [...PUBLIC_PAGES, "/executors/12", "/catalog?type=kitchen", "/about#services"]) expect(blocked(page), page).toBe(false);
  });

  it("prod: кабинеты, вход, API и документы по ссылке закрыты; /executors не задет правилом кабинета мастера", () => {
    for (const path of ["/api/v2/healthz", "/d/abc", "/login?next=%2Fdeals", "/register/executor", "/deals/42", "/requests/new", "/profile", "/executor/requests", "/operator", "/admin", "/ui-kit"]) {
      expect(blocked(path), path).toBe(true);
    }
    expect(blocked("/executors")).toBe(false);
  });

  it("prod: /landing — дубль главной гостя — закрыт, главная открыта", () => {
    expect(blocked("/landing")).toBe(true);
    expect(blocked("/")).toBe(false);
  });

  it("стенд (dev, staging): закрыт целиком", () => {
    for (const APP_ENV of ["dev", "staging"] as const) {
      expect(robotsFor({ APP_ENV, APP_URL: "http://localhost:3110" }).rules).toEqual({ userAgent: "*", disallow: "/" });
    }
  });

  it("обработчик читает переменные при запросе", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5442/senim_v2web_test");
    vi.stubEnv("APP_URL", "https://stand.example");
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("PAYMENT_PROVIDER", "manual");
    resetEnvCache();
    expect(robots().sitemap).toBe("https://stand.example/sitemap.xml");
  });
});
