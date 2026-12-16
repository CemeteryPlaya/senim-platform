import { z } from "zod";
import { common } from "@/i18n/ru/common";

/**
 * Ключи отметок подсказок (спека 2026-12-15, §4.6). Только перечень: прочие строки отвергаются и при записи (server action),
 * и при чтении (guideState отбрасывает строки, которых перечень не знает).
 */

/** Сценарии подсказок экранов (§4.2): по одному на экран, 1–3 шага. */
export const SCENARIO_IDS = [
  "buyer-home",
  "buyer-request-new",
  "buyer-offers",
  "buyer-deal",
  "buyer-chat",
  "master-home",
  "master-request",
  "master-deal",
  "master-profile",
] as const;

export type ScenarioId = (typeof SCENARIO_IDS)[number];

/** События «Готово» по сделке: деньги в банке, работа принята, первая оплата мастеру за работу. */
export type DealMilestone = "paid" | "accepted" | "first-payout";

export type GuideKey =
  | "intro:CLIENT"
  | "intro:EXECUTOR"
  | `guide:${ScenarioId}`
  | `milestone:${DealMilestone}:${string}`
  | "milestone:profile-ready"
  | "progress:profile-partial"
  | "guides:off";

/** Ключ хранится в `GuideMark.key`; с запасом на id сделки (cuid — 25 символов). */
export const GUIDE_KEY_MAX = 64;

const PARTS = [
  "intro:(?:CLIENT|EXECUTOR)",
  `guide:(?:${SCENARIO_IDS.join("|")})`,
  "milestone:(?:paid|accepted|first-payout):[a-z0-9]+",
  "milestone:profile-ready",
  "progress:profile-partial",
  "guides:off",
];
const PATTERN = new RegExp(`^(?:${PARTS.join("|")})$`);

export function isGuideKey(value: unknown): value is GuideKey {
  return typeof value === "string" && value.length <= GUIDE_KEY_MAX && PATTERN.test(value);
}

/** Схема входа server action: неверный ключ — VALIDATION с общим текстом (отметка фоновая, текст человеку не показывается). */
export const guideKeySchema: z.ZodType<GuideKey> = z.custom<GuideKey>(isGuideKey, { error: common.errors.invalid });
