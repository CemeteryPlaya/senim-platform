import { describe, expect, it } from "vitest";
import { consentDocument, consentTextSha256 } from "@/modules/identity";
import type { StepUser } from "./auth";
import { onboardingPosition, pendingOnboarding } from "./onboarding";

const CURRENT = { id: "c1", version: consentDocument("PD_PROCESSING").version, textSha256: consentTextSha256("PD_PROCESSING") };

function client(over: Partial<StepUser> = {}): StepUser {
  return {
    role: "CLIENT",
    roles: ["CLIENT"],
    executor: null,
    fullName: "Сапаров Ерлан",
    displayName: null,
    iinLast4: "1234",
    emailVerified: true,
    mfa: { required: false, verifiedAt: null },
    consents: [CURRENT],
    consentRevocationOpen: false,
    ...over,
  };
}

describe("onboardingPosition: «Шаг N из 2», последовательность постоянна", () => {
  it("новичок: 1/2 (согласие) → 2/2 (имя), без отката", () => {
    expect(onboardingPosition("consent")).toEqual({ step: 1, total: 2 });
    expect(onboardingPosition("welcome")).toEqual({ step: 2, total: 2 });
  });
});

describe("pendingOnboarding: что осталось пройти", () => {
  it("новый человек: согласие и имя по порядку; почты среди шагов нет", () => {
    expect(pendingOnboarding(client({ consents: [], fullName: null, iinLast4: null, emailVerified: false }))).toEqual(["consent", "welcome"]);
  });

  it("вернувшийся с согласием: только имя; с именем или ФИО — ничего", () => {
    expect(pendingOnboarding(client({ fullName: null, iinLast4: null }))).toEqual(["welcome"]);
    expect(pendingOnboarding(client({ fullName: null, iinLast4: null, displayName: "Ерлан" }))).toEqual([]);
    expect(pendingOnboarding(client({ displayName: null }))).toEqual([]);
  });

  it("без подтверждённой почты — пусто: оболочка обычная", () => {
    expect(pendingOnboarding(client({ fullName: null, iinLast4: null, displayName: "Ерлан", emailVerified: false }))).toEqual([]);
  });

  it("всё пройдено — пусто (обычная оболочка)", () => {
    expect(pendingOnboarding(client())).toEqual([]);
  });

  it("сотрудника площадки первые шаги не касаются", () => {
    expect(pendingOnboarding(client({ role: "OPERATOR", roles: ["OPERATOR"], consents: [], fullName: null, emailVerified: false }))).toEqual([]);
  });
});
