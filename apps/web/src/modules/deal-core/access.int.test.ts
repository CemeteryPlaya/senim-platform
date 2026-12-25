import { afterEach, describe, expect, it } from "vitest";
import { dealAt, makeDeal, makePhoto } from "../../../test/factories/deal";
import { actingAs, makeClient, makeExecutor, makeOperator } from "../../../test/factories";
import { db } from "@/platform/db";
import { resetEnvCache } from "@/platform/env";
import { addProgressReport, cancelDeal, dealPartyOf, firstReadyPhoto, getDealView, latestReportPhoto, leaveReview, listDeals, openDispute, payForDeal, startWork, submitReady } from "./index";


afterEach(() => {
  delete process.env.FEATURE_REVIEWS;
  resetEnvCache();
});

describe("IDOR: чужая сделка — «не найдено», а не «запрещено»", () => {
  it("чужой покупатель и чужой мастер не видят сделку и не могут ничего сделать", async () => {
    const f = await dealAt("PAID_HOLD");
    const strangerClient = await makeClient();
    const strangerExecutor = await makeExecutor();
    for (const stranger of [strangerClient, strangerExecutor]) {
      await expect(getDealView(stranger, f.dealId)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(payForDeal(stranger, { dealId: f.dealId })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(startWork(stranger, { dealId: f.dealId })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(cancelDeal(stranger, { dealId: f.dealId })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(openDispute(stranger, { dealId: f.dealId, reason: "OTHER", description: "Попытка чужого спора" })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(await dealPartyOf(stranger, f.dealId)).toBeNull();
      expect(await listDeals(stranger)).toEqual([]);
    }
    await expect(submitReady(strangerExecutor, { dealId: f.dealId, photoIds: [await makePhoto(strangerExecutor)] })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("стороны видят свою сделку в списке, оператор — все; несуществующая — NOT_FOUND", async () => {
    const a = await makeDeal();
    const b = await makeDeal();
    expect((await listDeals(a.client)).map((d) => d.id)).toEqual([a.dealId]);
    expect((await listDeals(b.executor)).map((d) => [d.id, d.myRole])).toEqual([[b.dealId, "EXECUTOR"]]);
    const operator = await makeOperator();
    expect((await listDeals(operator)).map((d) => d.id).sort()).toEqual([a.dealId, b.dealId].sort());
    expect((await getDealView(operator, a.dealId)).viewer).toBe("OPERATOR");
    const paid = await dealAt("PAID_HOLD", { client: a.client });
    expect((await listDeals(a.client)).find((d) => d.id === paid.dealId)).toMatchObject({ myRole: "CLIENT", money: { kind: "protected" }, estimate: { party: "CLIENT" } });
    await expect(getDealView(operator, "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("сторона в другой роли (ADR-004) — по активной роли: покупатель-мастер не платит за мастера", async () => {
    const both = await makeExecutor({ roles: ["EXECUTOR", "CLIENT"] });
    const f = await dealAt("SIGNED", { executor: both });
    await expect(payForDeal(actingAs(both, "CLIENT"), { dealId: f.dealId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(payForDeal(both, { dealId: f.dealId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await dealPartyOf(actingAs(both, "CLIENT"), f.dealId)).toBe("EXECUTOR");
  });

  it("оператор не действует за стороны", async () => {
    const f = await dealAt("PAID_HOLD");
    const operator = await makeOperator();
    await expect(startWork(operator, { dealId: f.dealId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(cancelDeal(operator, { dealId: f.dealId })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("«Ход работ»", () => {
  it("мастер добавляет отчёт с фото, пока идут работы; текст без контактов; покупатель уведомлён", async () => {
    const f = await dealAt("IN_PROGRESS");
    const { reportId } = await addProgressReport(f.executor, { dealId: f.dealId, title: "Каркас", text: "Собрал каркас, пишите в WhatsApp +77011234567", photoIds: [await makePhoto(f.executor, "PROGRESS_REPORT")] });
    const report = await db.progressReport.findUniqueOrThrow({ where: { id: reportId }, include: { photos: true } });
    expect(report.photos).toHaveLength(1);
    expect(report.text).not.toContain("77011234567");
    expect(await db.notification.count({ where: { userId: f.client.id, kind: "deal.progress" } })).toBe(1);
    expect((await getDealView(f.client, f.dealId)).progressReports).toHaveLength(1);
  });

  it("отчёт дважды с тем же ключом — один отчёт, одно событие аудита и уведомление, фото прикреплены один раз", async () => {
    const f = await dealAt("IN_PROGRESS");
    const photo = await makePhoto(f.executor, "PROGRESS_REPORT");
    const clientKey = crypto.randomUUID();
    const send = () => addProgressReport(f.executor, { dealId: f.dealId, text: "Собрал каркас", photoIds: [photo], clientKey });

    const a = await send();
    const b = await send();

    expect(b.reportId).toBe(a.reportId);
    expect(await db.progressReport.count({ where: { dealId: f.dealId } })).toBe(1);
    expect(await db.auditEvent.count({ where: { action: "deal.progress.reported", entityId: a.reportId } })).toBe(1);
    expect(await db.notification.count({ where: { userId: f.client.id, kind: "deal.progress" } })).toBe(1);
    expect(await db.storedFile.count({ where: { progressReportId: a.reportId } })).toBe(1);
  });

  it("тот же ключ в другой сделке — новый отчёт", async () => {
    const one = await dealAt("IN_PROGRESS");
    const two = await dealAt("IN_PROGRESS", { executor: one.executor });
    const clientKey = crypto.randomUUID();
    const a = await addProgressReport(one.executor, { dealId: one.dealId, text: "Первая сделка", clientKey });
    const b = await addProgressReport(two.executor, { dealId: two.dealId, text: "Вторая сделка", clientKey });
    expect(b.reportId).not.toBe(a.reportId);
  });

  it("последнее фото отчёта (обложка): фото самого свежего отчёта с фото, название отчёта; чужому — NOT_FOUND; нет фото — null", async () => {
    const f = await dealAt("IN_PROGRESS");
    expect(await latestReportPhoto(f.client, f.dealId)).toBeNull();
    const early = await makePhoto(f.executor, "PROGRESS_REPORT");
    await addProgressReport(f.executor, { dealId: f.dealId, title: "Каркас", text: "Собрал каркас", photoIds: [early] });
    const late = await makePhoto(f.executor, "PROGRESS_REPORT");
    await addProgressReport(f.executor, { dealId: f.dealId, title: "Фасады", text: "Навесил фасады", photoIds: [late] });
    await addProgressReport(f.executor, { dealId: f.dealId, text: "Отчёт без фото" });

    expect(await latestReportPhoto(f.client, f.dealId)).toMatchObject({ id: late, reportTitle: "Фасады" });
    expect(await latestReportPhoto(f.executor, f.dealId)).toMatchObject({ id: late });
    await expect(latestReportPhoto(await makeClient(), f.dealId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("отчёт одним фото, без текста", async () => {
    const f = await dealAt("IN_PROGRESS");
    const photo = await makePhoto(f.executor, "PROGRESS_REPORT");
    await addProgressReport(f.executor, { dealId: f.dealId, photoIds: [photo] });
    expect((await getDealView(f.client, f.dealId)).progressReports).toMatchObject([{ text: "" }]);
    await expect(addProgressReport(f.executor, { dealId: f.dealId, text: "" })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("первое фото сдачи (обложка после сдачи): по порядку мастера; до сдачи — null; чужому — NOT_FOUND", async () => {
    const f = await dealAt("IN_PROGRESS");
    expect(await firstReadyPhoto(f.client, f.dealId)).toBeNull();
    const photos = [await makePhoto(f.executor), await makePhoto(f.executor)];
    await submitReady(f.executor, { dealId: f.dealId, photoIds: photos });
    expect(await firstReadyPhoto(f.client, f.dealId)).toMatchObject({ id: photos[0], src: expect.any(String) });
    expect(await firstReadyPhoto(f.executor, f.dealId)).toMatchObject({ id: photos[0] });
    await expect(firstReadyPhoto(await makeClient(), f.dealId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("до начала работ — нельзя; покупатель — нельзя", async () => {
    const f = await dealAt("PAID_HOLD");
    await expect(addProgressReport(f.executor, { dealId: f.dealId, text: "Рано" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(addProgressReport(f.client, { dealId: f.dealId, text: "Не мастер" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("отзыв (флаг reviews)", () => {
  it("флаг выключен — недоступно; включён — только покупатель и только после выплаты", async () => {
    const f = await dealAt("IN_PROGRESS");
    process.env.FEATURE_REVIEWS = "false";
    resetEnvCache();
    await expect(leaveReview(f.client, { dealId: f.dealId, rating: 5 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    process.env.FEATURE_REVIEWS = "true";
    resetEnvCache();
    await expect(leaveReview(f.client, { dealId: f.dealId, rating: 5 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(leaveReview(f.executor, { dealId: f.dealId, rating: 5 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveReview(f.client, { dealId: f.dealId, rating: 7 })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
