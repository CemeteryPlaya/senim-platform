import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { CLIENTS, EXECUTORS } from "./data";
import { markSeededGuidesOff } from "./guides";

/**
 * Засеянные люди входят без оверлеев подсказок (спека 2026-12-15, R10): сид ставит им «Не показывать подсказки». Полный сид
 * дорогой (seed.int.test), поэтому здесь — люди сида с их телефонами напрямую в базе.
 */

const seeded = (phone: string, role: "CLIENT" | "EXECUTOR") => db.user.create({ data: { phone, role, roles: [role] } });
const marks = () => db.guideMark.findMany({ select: { userId: true, key: true }, orderBy: { userId: "asc" } });

describe("markSeededGuidesOff", () => {
  it("ставит guides:off засеянным людям; повтор не падает и не плодит строки; номер без строки User пропускается", async () => {
    const buyer = await seeded(CLIENTS.aigerim.phone, "CLIENT");
    const master = await seeded(Object.values(EXECUTORS)[0]!.person.phone, "EXECUTOR");
    const stranger = await seeded("+77009998877", "CLIENT");
    const phones = [buyer.phone, master.phone, CLIENTS.daniyar.phone];

    expect(await markSeededGuidesOff(db, phones)).toBe(2);
    const expected = [buyer.id, master.id].sort().map((userId) => ({ userId, key: "guides:off" }));
    expect(await marks()).toEqual(expected);

    expect(await markSeededGuidesOff(db, phones)).toBe(0);
    expect(await marks()).toEqual(expected);
    expect(await db.guideMark.count({ where: { userId: stranger.id } })).toBe(0);
  });

  it("другие отметки человека не трогает", async () => {
    const buyer = await seeded(CLIENTS.madina.phone, "CLIENT");
    await db.guideMark.create({ data: { userId: buyer.id, key: "intro:CLIENT" } });
    await markSeededGuidesOff(db, [buyer.phone]);
    expect((await db.guideMark.findMany({ where: { userId: buyer.id }, orderBy: { key: "asc" } })).map((m) => m.key)).toEqual(["guides:off", "intro:CLIENT"]);
  });

  it("пустой список — ничего", async () => {
    expect(await markSeededGuidesOff(db, [])).toBe(0);
  });
});
