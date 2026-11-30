import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/platform/env";
import { homePathFor } from "./home-path";

// Флаги читаются через env(), а env() требует строку подключения к базе — в модульном тесте её нет.
beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgresql://unit-test");
  resetEnvCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("homePathFor", () => {
  it("ведёт каждую роль на её главный экран", () => {
    expect(homePathFor({ role: "CLIENT", executor: null })).toBe("/requests");
    expect(homePathFor({ role: "OPERATOR", executor: null })).toBe("/operator");
    expect(homePathFor({ role: "EXECUTOR", executor: { status: "APPROVED" } })).toBe("/executor/requests");
  });

  it("администратора — сразу в админку v2 (в v1 её нет)", () => {
    expect(homePathFor({ role: "ADMIN", executor: null })).toBe("/v2/admin");
  });

  it("исполнителя без подтверждения — на экран статуса регистрации", () => {
    expect(homePathFor({ role: "EXECUTOR", executor: { status: "PENDING" } })).toBe("/register/executor");
    expect(homePathFor({ role: "EXECUTOR", executor: null })).toBe("/register/executor");
  });

  it("замерщика без флага preContractFlows — в профиль (замеров нет), с флагом — на замеры", () => {
    expect(homePathFor({ role: "MEASURER", executor: null })).toBe("/profile");
    vi.stubEnv("FEATURE_PRE_CONTRACT_FLOWS", "true");
    resetEnvCache();
    expect(homePathFor({ role: "MEASURER", executor: null })).toBe("/measurer");
  });
});
