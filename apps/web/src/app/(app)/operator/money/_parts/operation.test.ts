import { describe, expect, it } from "vitest";
import { formatTiyn } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { confirmWindow, failDescription, type Operation } from "./operation";

const t = ru.app.operatorQueues.money;
const op = (type: Operation["type"]): Operation => ({
  id: "t1",
  type,
  amountTiyn: 9_400_000n,
  dealNumber: 41,
  clientName: "Асель Н.",
  executorName: "ИП «Арман»",
  account: t.payoutIban("•••• 0100"),
});

describe("окно «Отказ банка»: кто узнает причину — по операции", () => {
  it("операция, сумма и сделка названы; о доходе платформы стороны не узнают", () => {
    const release = failDescription(op("RELEASE"));
    expect(release).toContain(t.types.RELEASE);
    expect(release).toContain(formatTiyn(9_400_000n));
    expect(release).toContain("№41");
    expect(release).toContain(t.failLead.common);
    expect(failDescription(op("SPLIT_PLATFORM"))).toContain(t.failLead.platform);
    expect(failDescription(op("SPLIT_PLATFORM"))).not.toContain(t.failLead.common);
  });

  it("оплата — ещё и как снять запрос покупателя, который передумал", () => {
    expect(failDescription(op("HOLD"))).toContain(t.failLead.hold);
    expect(failDescription(op("REFUND"))).not.toContain(t.failLead.hold);
  });
});

describe("окно перед подтверждением", () => {
  it("только выплата мастеру и возврат: получатель, сумма, сделка; у выплаты — последние знаки счёта", () => {
    const master = confirmWindow(op("SPLIT_MASTER"));
    for (const part of ["ИП «Арман»", "•••• 0100", formatTiyn(9_400_000n), "№41"]) expect(master?.body).toContain(part);
    expect(confirmWindow(op("REFUND"))?.body).toContain("Асель Н.");
    for (const type of ["HOLD", "RELEASE", "SPLIT_PLATFORM"] as const) expect(confirmWindow(op(type))).toBeNull();
  });
});
