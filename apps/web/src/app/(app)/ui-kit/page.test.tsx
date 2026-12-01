import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ appEnv: "prod" as "dev" | "staging" | "prod" }));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/platform/env", () => ({ env: () => ({ APP_ENV: h.appEnv }) }));
vi.mock("@/platform/device", () => ({ getDevice: async () => "mobile" }));
vi.mock("@/kit/theme", () => ({ getTheme: async () => "system" }));
vi.mock("../_shell/theme-actions", () => ({ chooseTheme: vi.fn(async () => undefined), setTheme: vi.fn() }));
vi.mock("./form-sample-actions", () => ({ sampleAction: vi.fn(), maskSampleAction: vi.fn(), codeSampleAction: vi.fn() }));

const { default: UiKit } = await import("./page");

const open = () => UiKit({ searchParams: Promise.resolve({}) });

describe("/ui-kit — витрина только для разработки (после переключения на корневые адреса)", () => {
  beforeEach(() => {
    h.appEnv = "prod";
  });

  it.each(["prod", "staging"] as const)("APP_ENV=%s — «Страница не найдена»", async (appEnv) => {
    h.appEnv = appEnv;
    await expect(open()).rejects.toThrow("notFound");
  });

  it("APP_ENV=dev — страница есть", async () => {
    h.appEnv = "dev";
    await expect(open()).resolves.toBeTruthy();
  });
});
