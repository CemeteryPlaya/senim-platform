import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { db } from "@/platform/db";
import { makeClient, makeOperator } from "../../../test/factories";
import { dealAt, makePhoto } from "../../../test/factories/deal";
import { disputePhotos, openDispute, submitDisputePosition } from "./index";

const open = async (f: Awaited<ReturnType<typeof dealAt>>, photos: number) =>
  openDispute(f.client, {
    dealId: f.dealId,
    reason: "QUALITY",
    description: "Фасады не совпадают с договором",
    photoIds: await Promise.all(Array.from({ length: photos }, () => makePhoto(f.client, "DISPUTE"))),
  });

describe("disputePhotos: фото последнего спора", () => {
  it("сторона сделки видит фото спора адресами; спора нет — пусто", async () => {
    const f = await dealAt("PAID_HOLD");
    expect(await disputePhotos(f.client, f.dealId)).toEqual([]);
    await open(f, 2);
    const mine = await disputePhotos(f.client, f.dealId);
    expect(mine).toHaveLength(2);
    for (const photo of mine) expect(photo.src).toMatch(/^(\/|https?:)/);
    expect((await disputePhotos(f.executor, f.dealId)).map((p) => p.id).sort()).toEqual(mine.map((p) => p.id).sort());
  });

  it("оператор видит фото спора; мастер другой сделки — «не найдено»", async () => {
    const f = await dealAt("PAID_HOLD");
    await open(f, 1);
    expect(await disputePhotos(await makeOperator(), f.dealId)).toHaveLength(1);
    const other = await dealAt("PAID_HOLD");
    await expect(disputePhotos(other.executor, f.dealId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("чьё фото — по стороне сделки: обе стороны и оператор видят одно и то же", async () => {
    const f = await dealAt("PAID_HOLD");
    const { disputeId } = await open(f, 1);
    await submitDisputePosition(f.executor, { disputeId, position: "Фасады те, что в оферте", photoIds: [await makePhoto(f.executor, "DISPUTE")] });
    for (const user of [f.client, f.executor, await makeOperator()]) expect((await disputePhotos(user, f.dealId)).map((p) => p.by)).toEqual(["CLIENT", "EXECUTOR"]);
  });

  it("не больше 12 фото от стороны на весь спор: сверх предела — отказ без изменений, повтор тех же фото — не новые", async () => {
    const f = await dealAt("PAID_HOLD");
    const { disputeId } = await open(f, 5);
    const photos = (user: typeof f.client | typeof f.executor, n: number) => Promise.all(Array.from({ length: n }, () => makePhoto(user, "DISPUTE")));
    const more = await photos(f.client, 7);
    await submitDisputePosition(f.client, { disputeId, position: "Прикладываю ещё фото", photoIds: more });

    const over = submitDisputePosition(f.client, { disputeId, position: "И ещё одно фото", photoIds: await photos(f.client, 1) });
    await expect(over).rejects.toMatchObject({ code: "VALIDATION", message: ru.deal.validation.tooManyPhotos(12) });
    expect(await db.dispute.findUniqueOrThrow({ where: { id: disputeId } })).toMatchObject({ clientPosition: "Прикладываю ещё фото" });
    await submitDisputePosition(f.client, { disputeId, position: "Прикладываю ещё фото", photoIds: more });
    // У второй стороны — свой предел.
    await submitDisputePosition(f.executor, { disputeId, position: "Вот фото из цеха", photoIds: await photos(f.executor, 12) });
    expect((await disputePhotos(f.client, f.dealId)).filter((p) => p.by === "CLIENT")).toHaveLength(12);
  });

  it("чужой — «не найдено», несуществующая сделка — тоже", async () => {
    const f = await dealAt("PAID_HOLD");
    await open(f, 1);
    await expect(disputePhotos(await makeClient("Нурланов Айдос Ержанович"), f.dealId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(disputePhotos(f.client, "net-takoj")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
