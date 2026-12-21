import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { makeDeal } from "../../../test/factories/deal";
import { acceptedDeals } from "./accepted";

/** «Работа принята» для «Готово» (спека 2026-12-15, R11): время — `Deal.acceptedAt`, окно — по нему, сторона — по сделке. */

const at = (day: number) => new Date(Date.UTC(2026, 11, day, 10));
const acceptAt = (dealId: string, acceptedAt: Date) => db.deal.update({ where: { id: dealId }, data: { acceptedAt } });

describe("acceptedDeals", () => {
  it("принятые после since сделки стороны — по возрастанию acceptedAt; непринятые и чужие не попадают", async () => {
    const a = await makeDeal();
    const b = await makeDeal({ client: a.client, executor: a.executor });
    const open = await makeDeal({ client: a.client, executor: a.executor });
    const foreign = await makeDeal();
    await acceptAt(b.dealId, at(3));
    await acceptAt(a.dealId, at(5));
    await acceptAt(foreign.dealId, at(4));

    const expected = [
      { id: b.dealId, acceptedAt: at(3) },
      { id: a.dealId, acceptedAt: at(5) },
    ];
    expect(await acceptedDeals({ clientId: a.client.id }, { since: at(1) })).toEqual(expected);
    expect(await acceptedDeals({ executorId: a.executor.executor.id }, { since: at(1) })).toEqual(expected);
    expect((await acceptedDeals({ clientId: a.client.id }, { since: at(1) })).map((d) => d.id)).not.toContain(open.dealId);
  });

  it("since — строго позже; dealId — только эта сделка", async () => {
    const a = await makeDeal();
    const b = await makeDeal({ client: a.client });
    await acceptAt(a.dealId, at(3));
    await acceptAt(b.dealId, at(6));
    const party = { clientId: a.client.id };

    expect((await acceptedDeals(party, { since: at(3) })).map((d) => d.id)).toEqual([b.dealId]);
    expect((await acceptedDeals(party, { since: at(6) })).map((d) => d.id)).toEqual([]);
    expect((await acceptedDeals(party, { since: at(1), dealId: a.dealId })).map((d) => d.id)).toEqual([a.dealId]);
    expect((await acceptedDeals(party, { since: at(4), dealId: a.dealId })).map((d) => d.id)).toEqual([]);
  });

  it("id пользователя мастера — не id профиля: по нему сделок мастера нет", async () => {
    const f = await makeDeal();
    await acceptAt(f.dealId, at(3));
    expect(await acceptedDeals({ executorId: f.executor.id }, { since: at(1) })).toEqual([]);
    expect(await acceptedDeals({ clientId: f.executor.id }, { since: at(1) })).toEqual([]);
  });
});
