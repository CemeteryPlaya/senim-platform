import { describe, expect, it } from "vitest";
import { dealProgressView } from "./deal-progress";

describe("dealProgressView — шесть шагов (подпись оферты и оплата — раздельно)", () => {
  it.each([
    ["CREATED", false, 0],
    ["CREATED", true, 1],
    ["PAID_HOLD", true, 2],
    ["IN_PROGRESS", true, 2],
    ["READY", true, 4],
    ["ACCEPTED", true, 5],
    ["SPLIT_PAYOUT", true, 6],
  ] as const)("%s, оферта заключена: %s → шаг %i", (status, signed, current) => {
    expect(dealProgressView({ status, signed, hasOpenDispute: false })).toEqual({ kind: "steps", current, muted: false });
  });

  it("CANCELLED и REFUNDED — плашка вместо шагов", () => {
    expect(dealProgressView({ status: "CANCELLED", signed: true, hasOpenDispute: false })).toEqual({ kind: "banner", tone: "cancelled" });
    expect(dealProgressView({ status: "REFUNDED", signed: true, hasOpenDispute: false })).toEqual({ kind: "banner", tone: "refunded" });
  });

  it("спор поверх PAID_HOLD и READY: шаги те же, но серые", () => {
    expect(dealProgressView({ status: "PAID_HOLD", signed: true, hasOpenDispute: true })).toEqual({ kind: "steps", current: 2, muted: true });
    expect(dealProgressView({ status: "READY", signed: true, hasOpenDispute: true })).toEqual({ kind: "steps", current: 4, muted: true });
  });

  it("у конечных статусов спор не меняет вид", () => {
    expect(dealProgressView({ status: "CANCELLED", signed: true, hasOpenDispute: true })).toEqual({ kind: "banner", tone: "cancelled" });
  });
});
