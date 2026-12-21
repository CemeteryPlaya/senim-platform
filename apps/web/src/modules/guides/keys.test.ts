import { describe, expect, it } from "vitest";
import { guideKeySchema, SCENARIO_IDS } from "./keys";

const DEAL = "cmj1x2y3z0000abcd1234efgh";

describe("перечень ключей отметок (§4.6)", () => {
  it("сценарии — 9 экранов из таблицы §4.2", () => {
    expect(SCENARIO_IDS).toEqual([
      "buyer-home",
      "buyer-request-new",
      "buyer-offers",
      "buyer-deal",
      "buyer-chat",
      "master-home",
      "master-request",
      "master-deal",
      "master-profile",
    ]);
  });

  it.each([
    "intro:CLIENT",
    "intro:EXECUTOR",
    ...SCENARIO_IDS.map((id) => `guide:${id}`),
    `milestone:paid:${DEAL}`,
    `milestone:accepted:${DEAL}`,
    `milestone:first-payout:${DEAL}`,
    "milestone:profile-ready",
    "progress:profile-partial",
    "guides:off",
  ])("ключ «%s» проходит", (key) => {
    expect(guideKeySchema.safeParse(key)).toEqual({ success: true, data: key });
  });

  it.each([
    "guide:unknown",
    "milestone:paid:",
    "intro:OPERATOR",
    "guides:on",
    `milestone:paid:${"a".repeat(64)}`,
    "milestone:refund:" + DEAL,
    `milestone:paid:${DEAL}:x`,
    "milestone:paid:ABC",
    "milestone:profile-ready:x",
    " guides:off",
    "guides:off ",
    "",
  ])("ключ «%s» отвергается", (key) => {
    expect(guideKeySchema.safeParse(key).success).toBe(false);
  });

  it("не строка — отвергается", () => {
    for (const value of [null, undefined, 1, {}, ["guides:off"]]) expect(guideKeySchema.safeParse(value).success).toBe(false);
  });

  it("строка длиннее 64 символов — отвергается, даже если похожа на ключ", () => {
    const key = `milestone:first-payout:${"a".repeat(64 - "milestone:first-payout:".length + 1)}`;
    expect(key.length).toBe(65);
    expect(guideKeySchema.safeParse(key).success).toBe(false);
    expect(guideKeySchema.safeParse(key.slice(0, 64)).success).toBe(true);
  });
});
