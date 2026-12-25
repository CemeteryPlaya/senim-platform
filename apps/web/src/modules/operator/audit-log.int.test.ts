import { describe, expect, it } from "vitest";
import { recordAudit } from "@/modules/audit";
import { actorOf } from "@/modules/identity";
import { db, transaction } from "@/platform/db";
import { makeClient, makeOperator } from "../../../test/factories";
import { searchAudit } from "./audit-log";

describe("журнал действий: кто сделал", () => {
  it("у сотрудника — имя, у стороны и системы имени нет", async () => {
    const operator = await makeOperator();
    await db.user.update({ where: { id: operator.id }, data: { fullName: "Алия Сотрудник" } });
    const client = await makeClient();
    await db.user.update({ where: { id: client.id }, data: { fullName: "Покупатель Секретный" } });
    await transaction(async (tx) => {
      for (const actor of [actorOf(operator), actorOf(client), { kind: "system" as const, name: "test" }]) {
        await recordAudit(tx, { actor, action: "p12.name", entity: { type: "test", id: "1" } });
      }
    });
    const { events } = await searchAudit(operator, { action: "p12.name" });
    expect(events.map((e) => [e.actorRole, e.actorName])).toEqual([
      ["SYSTEM", null],
      ["CLIENT", null],
      ["OPERATOR", "Алия Сотрудник"],
    ]);
  });
});
