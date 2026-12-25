import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db";
import { makeOperator } from "../../../test/factories";
import { makeDeal } from "../../../test/factories/deal";
import { freshBrowser } from "../../../test/factories/identity";
import { signInAs } from "../../../test/factories/session";
import { identityFake } from "../../../test/stubs/identity";
import { getOperatorDeal } from "./deals";
import { getExecutorCard } from "./executors";
import { checkIdentity } from "./identity-check";

vi.mock("next/headers", async () => (await import("../../../test/factories/identity")).nextHeadersMock);

beforeEach(() => freshBrowser());

const views = () => db.auditEvent.findMany({ where: { action: "pii.identity_viewed" }, orderBy: { createdAt: "asc" } });

describe("checkIdentity: оператор смотрит полный ИИН (ADR-021)", () => {
  it("покупатель и мастер: полные данные в ответе, в журнале — кто, чьи и номер просмотра, без самих данных", async () => {
    const f = await makeDeal();
    const operator = await makeOperator();
    await signInAs(operator);
    const clientIin = identityFake.personIinOf(f.client.id);
    const masterIin = identityFake.partyNumbersOf(f.executor.id)?.binIin;

    expect(await checkIdentity(operator, { userId: f.client.id })).toEqual({ fullName: f.client.fullName, iin: clientIin, party: null });
    expect(await checkIdentity(operator, { userId: f.executor.id })).toMatchObject({ party: { legalForm: "IP", binIin: masterIin } });

    const events = await views();
    expect(events.map((e) => [e.actorId, e.entityType, e.entityId, e.scope])).toEqual([
      [operator.id, "user", f.client.id, `user:${f.client.id}`],
      [operator.id, "user", f.executor.id, `executor:${f.executor.executor.id}`],
    ]);
    expect(events[0].meta).toEqual({ checkId: expect.any(String) });
    const text = JSON.stringify(events.map((e) => [e.before, e.after, e.meta]));
    for (const value of [clientIin, masterIin, f.client.fullName]) expect(text).not.toContain(value);
    // Просмотр виден в истории карточки мастера.
    expect((await getExecutorCard(operator, f.executor.executor.id)).history.some((h) => h.action === "pii.identity_viewed")).toBe(true);
  });

  it("человека нет в identity — NOT_FOUND; отказ identity (второй фактор) — без записи в журнал", async () => {
    const f = await makeDeal();
    const operator = await makeOperator();
    await signInAs(operator);
    await expect(checkIdentity(operator, { userId: "00000000-0000-4000-8000-000000000000" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await signInAs(operator, "OPERATOR", { mfaVerifiedAt: null });
    await expect(checkIdentity(operator, { userId: f.client.id })).rejects.toMatchObject({ code: "MFA_REQUIRED" });
    expect(await views()).toHaveLength(0);
  });

  it("карточка сделки сама полного ИИН не несёт — только id покупателя и последние 4 цифры", async () => {
    const f = await makeDeal();
    const operator = await makeOperator();
    await signInAs(operator);
    const card = await getOperatorDeal(operator, f.dealId);
    const iin = identityFake.personIinOf(f.client.id) ?? "";
    expect(card.deal.clientId).toBe(f.client.id);
    expect(JSON.stringify(card, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v))).not.toContain(iin);
  });
});
