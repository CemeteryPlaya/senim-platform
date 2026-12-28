import { describe, expect, it } from "vitest";
import { disputePositionSchema, openDisputeSchema } from "@/modules/deal-core";
import type { MoneyBlock } from "@/modules/payments";
import { DisputeReason } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { afterDispute, canSupplement, disputeScreen, disputeTexts, photoGroups, positionRows, positionsOf, reasonText, REASONS, resolvedRefund, resolvedShare, resolvedText, TEXT_MAX, TEXT_MIN, textValid } from "./dispute-view";

describe("disputeScreen: какой экран по состоянию спора", () => {
  const open = { status: "OPEN" as const };
  const resolved = { status: "RESOLVED" as const };
  it.each([
    ["спора нет, открыть можно — форма", null, true, false, "form"],
    ["спора нет, просят новый — та же форма", null, true, true, "form"],
    ["спора нет, открыть нельзя — карточка сделки", null, false, true, "back"],
    ["спор открыт — его состояние", open, false, false, "open"],
    ["спор открыт, просят новый (и модуль «разрешает») — его состояние", open, true, true, "open"],
    ["спор решён, сделка продолжается — сначала решение оператора", resolved, true, false, "resolved"],
    ["спор решён, сделка продолжается, просят новый — форма", resolved, true, true, "form"],
    ["спор решён, открыть нельзя — итог, даже если просят новый", resolved, false, true, "resolved"],
  ] as const)("%s", (_name, dispute, canOpen, wantsNew, expected) => {
    expect(disputeScreen(dispute, canOpen, wantsNew)).toBe(expected);
  });
});

describe("resolvedText: решение словами стороны", () => {
  it.each(["CLIENT", "EXECUTOR"] as const)("%s: «продолжить» обещает оплату после приёмки, только пока сделка идёт", (side) => {
    const r = disputeTexts(side).resolved;
    expect(resolvedText(side, "CONTINUE", "going")).toEqual(r.outcome.CONTINUE);
    expect(r.outcome.CONTINUE.body).toContain("новый спор");
    expect(resolvedText(side, "CONTINUE", "over")).toEqual({ title: r.outcome.CONTINUE.title, body: r.continueOver });
    expect(r.continueOver).not.toMatch(/получит/);
  });
  it.each(["CLIENT", "EXECUTOR"] as const)("%s: возврат и раздел — одни слова, идёт сделка или нет", (side) => {
    for (const outcome of ["FULL_REFUND", "PARTIAL_SPLIT", "FULL_PAYOUT"] as const) {
      for (const after of ["inspect", "buyerSigned", "masterSigns", "going", "over"] as const) expect(resolvedText(side, outcome, after)).toEqual(disputeTexts(side).resolved.outcome[outcome]);
    }
  });
  it("«проверьте мебель ещё раз» — только покупателю и только когда мебель сдана и он не подписал акт", () => {
    expect(resolvedText("CLIENT", "CONTINUE", "inspect").body).toMatch(/Проверьте мебель ещё раз.*не подписывайте акт/);
    expect(resolvedText("CLIENT", "CONTINUE", "going").body).not.toMatch(/Проверьте|акт/);
    expect(resolvedText("EXECUTOR", "CONTINUE", "inspect")).toEqual(disputeTexts("EXECUTOR").resolved.outcome.CONTINUE);
    const deal = (action: "signAct" | "waitReady" | "cancelled", openDispute: boolean) => ({ next: { action }, can: { openDispute } });
    expect(afterDispute(deal("signAct", true))).toBe("inspect");
    expect(afterDispute(deal("waitReady", true))).toBe("going");
    expect(afterDispute(deal("cancelled", false))).toBe("over");
  });
  it("покупатель акт подписал, мастер нет: одному — что ждём подпись мастера, другому — что подписать; обещания «когда примете мебель» нет", () => {
    const buyer = resolvedText("CLIENT", "CONTINUE", afterDispute({ next: { action: "waitMasterActSignature" }, can: { openDispute: true } }));
    expect(buyer.body).toMatch(/Вы уже подписали акт приёмки: мастер получит оплату, когда подпишет его тоже/);
    const master = resolvedText("EXECUTOR", "CONTINUE", afterDispute({ next: { action: "signActEcp" }, can: { openDispute: true } }));
    expect(master.body).toMatch(/Подпишите акт приёмки/);
    for (const { title, body } of [buyer, master]) {
      expect(title).toBe("Решено: сделка продолжается");
      expect(body).not.toMatch(/прим(ете|ет) мебель/);
    }
    // Мастер подписал, покупатель нет: ждём, что он примет мебель.
    expect(afterDispute({ next: { action: "waitAct" }, can: { openDispute: true } })).toBe("going");
  });
  it.each(["CLIENT", "EXECUTOR"] as const)("%s: вся цена мастеру — ни «части», ни «остатка»", (side) => {
    const { title, body } = resolvedText(side, "FULL_PAYOUT", "over");
    expect(`${title} ${body}`).not.toMatch(/част|остат|делят/);
    expect(`${title} ${body}`).toMatch(side === "CLIENT" ? /мастеру.*возврата вам нет/ : /вам.*за вычетом/);
  });
});

describe("photoGroups: чьё фото", () => {
  const photo = (id: string, by: "CLIENT" | "EXECUTOR") => ({ id, src: `/f/${id}`, by });
  it("свои — первыми, у каждой стороны свои слова; номера сквозные; пустой группы нет", () => {
    const photos = [photo("a", "CLIENT"), photo("b", "EXECUTOR"), photo("c", "CLIENT")];
    const shape = (side: "CLIENT" | "EXECUTOR", list = photos) => photoGroups(side, list).map((g) => [g.title, g.photos.map((p) => p.id), g.photos.map((p) => p.alt)]);
    expect(shape("CLIENT")).toEqual([
      ["Ваши фото", ["a", "c"], ["Фото к спору 1 из 3", "Фото к спору 2 из 3"]],
      ["Фото мастера", ["b"], ["Фото к спору 3 из 3"]],
    ]);
    expect(shape("EXECUTOR").map(([title, ids]) => [title, ids])).toEqual([["Ваши фото", ["b"]], ["Фото покупателя", ["a", "c"]]]);
    expect(shape("CLIENT", [photo("b", "EXECUTOR")]).map(([title]) => title)).toEqual(["Фото мастера"]);
    expect(shape("CLIENT", [])).toEqual([]);
  });
});

describe("границы текста совпадают с модулем deal-core", () => {
  const base = { dealId: "d1", reason: "OTHER" as const };
  it("описание спора", () => {
    expect(openDisputeSchema.safeParse({ ...base, description: "а".repeat(TEXT_MIN - 1) }).success).toBe(false);
    expect(openDisputeSchema.safeParse({ ...base, description: "а".repeat(TEXT_MIN) }).success).toBe(true);
    expect(openDisputeSchema.safeParse({ ...base, description: "а".repeat(TEXT_MAX) }).success).toBe(true);
    expect(openDisputeSchema.safeParse({ ...base, description: "а".repeat(TEXT_MAX + 1) }).success).toBe(false);
  });
  it("позиция", () => {
    expect(disputePositionSchema.safeParse({ disputeId: "x", position: "а".repeat(TEXT_MIN - 1) }).success).toBe(false);
    expect(disputePositionSchema.safeParse({ disputeId: "x", position: "а".repeat(TEXT_MIN) }).success).toBe(true);
    expect(disputePositionSchema.safeParse({ disputeId: "x", position: "а".repeat(TEXT_MAX + 1) }).success).toBe(false);
  });
  it("textValid не считает пробелы по краям", () => {
    expect(textValid("         а")).toBe(false);
    expect(textValid(` ${"а".repeat(TEXT_MIN)} `)).toBe(true);
  });
});

describe("resolvedRefund: возврат покупателю по журналу", () => {
  const completed =(paid: bigint, refunded: bigint) => ({ kind: "completed", paidToMasterTiyn: paid, refundedTiyn: refunded }) as MoneyBlock;
  it("раздел: только возврат (доля мастера не возвращается)", () => {
    expect(resolvedRefund(completed(40n, 60n))).toBe(60n);
  });
  it("выплата без возврата — нет", () => {
    expect(resolvedRefund(completed(40n, 0n))).toBeNull();
  });
  it("полный возврат", () => {
    expect(resolvedRefund({ kind: "refunded", amountTiyn: 100n } as MoneyBlock)).toBe(100n);
  });
  it("деньги ещё в банке — нет", () => {
    expect(resolvedRefund({ kind: "protected" } as MoneyBlock)).toBeNull();
  });
});

describe("причины спора", () => {
  it("список — перечисление модуля; у каждой причины есть текст, лишних текстов нет", () => {
    expect([...REASONS].sort()).toEqual(Object.values(DisputeReason).sort());
    for (const reason of REASONS) expect(ru.app.deal.dispute.reasons[reason], reason).toMatch(/\S/);
    expect(Object.keys(ru.app.deal.dispute.reasons).sort()).toEqual([...REASONS].sort());
  });
});

describe("спор мастера", () => {
  it("тексты по стороне; причины мастера — те же ключи, что у модуля", () => {
    expect(disputeTexts("CLIENT")).toBe(ru.app.deal.dispute);
    expect(disputeTexts("EXECUTOR")).toBe(ru.app.masterDispute);
    expect(Object.keys(ru.app.masterDispute.reasons).sort()).toEqual([...REASONS].sort());
    for (const reason of REASONS) expect(ru.app.masterDispute.reasons[reason], reason).toMatch(/\S/);
  });

  it("последствия у мастера: «оплата вам приостановлена», у покупателя — как было", () => {
    // Последствие спора — в подзаголовке формы (карточки «Сейчас / Дальше» на форме нет) и в окне подтверждения.
    expect(ru.app.masterDispute.form.lead).toContain("оплата вам приостановится");
    expect(ru.app.masterDispute.open.now.body).toContain("Оплата вам приостановлена");
    expect(ru.app.deal.dispute.form.lead).toContain("оплата мастеру приостановится");
  });

  it("позиции: своя и другой стороны", () => {
    const d = { clientPosition: "покупатель", executorPosition: "мастер" };
    expect(positionsOf("CLIENT", d)).toEqual({ mine: "покупатель", other: "мастер" });
    expect(positionsOf("EXECUTOR", d)).toEqual({ mine: "мастер", other: "покупатель" });
  });

  it("открывшему позицию «не отправлена» не пишем: он описал её при открытии; второй стороне — «Описана выше»", () => {
    const d = { status: "OPEN" as const, openedBy: "CLIENT" as const, clientPosition: null, executorPosition: null };
    const [client, master] = [disputeTexts("CLIENT").open, disputeTexts("EXECUTOR").open];
    expect(positionRows("CLIENT", d)).toEqual({ mine: client.describedByYou, other: client.noPosition });
    expect(positionRows("EXECUTOR", d)).toEqual({ mine: master.noPosition, other: master.describedByOther });
    expect(positionRows("CLIENT", { ...d, clientPosition: "Дополнение", executorPosition: "Ответ" })).toEqual({ mine: "Дополнение", other: "Ответ" });
    expect(positionRows("CLIENT", { ...d, status: "RESOLVED" })).toEqual({ mine: client.describedByYou, other: "Не отправлена" });
  });

  it("«Дополнить» — только открывшему и пока он ничего не дописал", () => {
    const d = { status: "OPEN" as const, openedBy: "EXECUTOR" as const, clientPosition: null, executorPosition: null };
    expect(canSupplement("EXECUTOR", d)).toBe(true);
    expect(canSupplement("CLIENT", d)).toBe(false);
    expect(canSupplement("EXECUTOR", { ...d, executorPosition: "Дополнение" })).toBe(false);
  });

  it("причины мастера — его словами: «Качество работы» он бы выбрал против себя", () => {
    const buyer = ru.app.deal.dispute.reasons;
    const master = ru.app.masterDispute.reasons;
    for (const reason of ["QUALITY", "DEADLINE", "SCOPE"] as const) expect(master[reason], reason).not.toBe(buyer[reason]);
  });

  it("resolvedShare: оплата мастера при разделе, и когда ему вся цена; возврат целиком, «продолжить» и деньги в банке — нет", () => {
    const completed = (paid: bigint, refunded: bigint) => ({ kind: "completed", paidToMasterTiyn: paid, refundedTiyn: refunded }) as MoneyBlock;
    expect(resolvedShare(completed(40n, 60n), "PARTIAL_SPLIT")).toBe(40n);
    expect(resolvedShare(completed(94n, 0n), "FULL_PAYOUT")).toBe(94n);
    expect(resolvedShare(completed(94n, 0n), "CONTINUE")).toBeNull();
    expect(resolvedShare({ kind: "refunded", amountTiyn: 100n } as MoneyBlock, "FULL_REFUND")).toBeNull();
    expect(resolvedShare({ kind: "protected" } as MoneyBlock, "PARTIAL_SPLIT")).toBeNull();
  });
});

describe("как называется причина", () => {
  it("причина — словами открывшей стороны: мастер — нейтрально, покупатель — своими", () => {
    expect(reasonText("SCOPE", "EXECUTOR")).toBe(ru.app.masterDispute.reasons.SCOPE);
    expect(reasonText("SCOPE", "CLIENT")).toBe(ru.app.deal.dispute.reasons.SCOPE);
    expect(ru.app.masterDispute.reasons.SCOPE).not.toBe(ru.app.deal.dispute.reasons.SCOPE);
  });

  it("позиция другой стороны — один ключ у обеих сторон", () => {
    expect(ru.app.deal.dispute.open.otherPosition).toBe("Позиция мастера");
    expect(ru.app.masterDispute.open.otherPosition).toBe("Позиция покупателя");
  });
});
