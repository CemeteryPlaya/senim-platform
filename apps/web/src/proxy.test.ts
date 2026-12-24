import { AsyncLocalStorage } from "node:async_hooks";
import { beforeAll, describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import { config } from "./proxy";

type Matches = (typeof import("next/experimental/testing/server"))["unstable_doesMiddlewareMatch"];

describe("matcher proxy.ts", () => {
  let doesMatch: Matches;

  beforeAll(async () => {
    // Модуль Next берёт AsyncLocalStorage из globalThis уже при загрузке (на сервере его кладёт туда сам Next).
    Object.assign(globalThis, { AsyncLocalStorage });
    ({ unstable_doesMiddlewareMatch: doesMatch } = await import("next/experimental/testing/server"));
  });

  const matches = (url: string) => doesMatch({ config, url, nextConfig: {} });

  it.each(["/api/files/upload", "/api/files/upload?token=a.b"])("приём файла %s — мимо proxy: иначе Next обрезает тело", (url) => {
    expect(matches(url)).toBe(false);
  });

  it.each([
    "/",
    "/deals",
    "/api/push",
    "/api/files/request_room/2026/12/a.jpg",
    "/api/files/uploads/x",
    "/api/files/upload/x",
    "/api/files/uploadX",
  ])("%s — за паролем стенда", (url) => {
    expect(matches(url)).toBe(true);
  });
});

describe("предел копии тела для proxy.ts", () => {
  /** «5mb» → 5; запись другого вида — NaN, и сравнение не проходит. */
  const mb = (size: unknown) => Number(/^(\d+)mb$/.exec(String(size))?.[1]);

  it("больше предела серверных действий: это не отказ, а молчаливая обрезка", () => {
    const { proxyClientMaxBodySize, serverActions } = nextConfig.experimental ?? {};
    expect(mb(proxyClientMaxBodySize)).toBeGreaterThan(mb(serverActions?.bodySizeLimit));
  });
});
