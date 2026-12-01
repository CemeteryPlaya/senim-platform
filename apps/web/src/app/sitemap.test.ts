import { afterEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/platform/env";
import sitemap from "./sitemap";

/** Переменные, без которых env() не разбирается; база sitemap не нужна. */
function withAppUrl(url: string): void {
  vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5442/senim_v2web_test");
  vi.stubEnv("APP_URL", url);
  resetEnvCache();
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("sitemap.xml", () => {
  it("публичная оферта и политика конфиденциальности — в карте сайта, абсолютными адресами от APP_URL", () => {
    withAppUrl("https://senim.example/");
    const urls = sitemap().map((entry) => entry.url);
    expect(urls).toContain("https://senim.example/offer");
    expect(urls).toContain("https://senim.example/privacy");
    expect(urls).toContain("https://senim.example/");
  });

  it("только корневые адреса: ни /v2, ни страниц вошедших и API", () => {
    withAppUrl("https://senim.example");
    for (const { url } of sitemap()) {
      expect(new URL(url).pathname).not.toMatch(/^\/(v2|api|deals|requests|profile|operator|admin|login)(\/|$)/);
    }
  });
});
