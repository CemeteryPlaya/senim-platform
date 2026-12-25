import { describe, expect, it } from "vitest";
import type { DealStatus, DisputeOutcome } from "@/generated/prisma/enums";
import { computeDealMoney } from "@/modules/payments";
import { awaitsBankAfterDispute, settlementOf } from "./settlement";

const PRICE = 100_000_00n;
const resolved = (outcome: DisputeOutcome, masterShareTiyn: bigint | null = null) => ({ status: "RESOLVED" as const, outcome, masterShareTiyn });
const open = { status: "OPEN" as const, outcome: null, masterShareTiyn: null };

describe("awaitsBankAfterDispute: спор решён, деньги ещё в банке", () => {
  it.each<[string, DealStatus, Parameters<typeof awaitsBankAfterDispute>[1], boolean]>([
    ["раздел, сделка ещё «сдана»", "READY", [resolved("PARTIAL_SPLIT", 1n)], true],
    ["полный возврат, работы не закончены", "IN_PROGRESS", [resolved("FULL_REFUND")], true],
    ["прежний спор — «продолжить», новый — раздел", "READY", [resolved("CONTINUE"), resolved("PARTIAL_SPLIT", 1n)], true],
    ["«продолжить работу» денег не двигает", "READY", [resolved("CONTINUE")], false],
    ["спор ещё открыт", "READY", [open], false],
    ["споров не было", "READY", [], false],
    ["банк выплатил", "SPLIT_PAYOUT", [resolved("PARTIAL_SPLIT", 1n)], false],
    ["банк вернул", "REFUNDED", [resolved("FULL_REFUND")], false],
  ])("%s", (_name, status, disputes, expected) => {
    expect(awaitsBankAfterDispute(status, disputes)).toBe(expected);
  });
});

describe("settlementOf: суммы по решению спора", () => {
  it("раздел — с доли мастера: выплата минус 6%, доход, остаток покупателю; вместе — цена", () => {
    const share = 25_000_00n;
    const s = settlementOf(PRICE, [resolved("PARTIAL_SPLIT", share)]);
    expect(s).toEqual({ masterTiyn: computeDealMoney(share).payoutTiyn, platformTiyn: computeDealMoney(share).platformIncomeTiyn, refundTiyn: 75_000_00n });
    expect(s!.masterTiyn + s!.platformTiyn + s!.refundTiyn).toBe(PRICE);
  });

  it("полный возврат — мастеру и платформе ничего", () => {
    expect(settlementOf(PRICE, [resolved("FULL_REFUND")])).toEqual({ masterTiyn: 0n, platformTiyn: 0n, refundTiyn: PRICE });
  });

  it("спора не было, он открыт или решён «продолжить» — действуют суммы оферты", () => {
    for (const disputes of [[], [open], [resolved("CONTINUE")]]) expect(settlementOf(PRICE, disputes)).toBeNull();
  });
});
