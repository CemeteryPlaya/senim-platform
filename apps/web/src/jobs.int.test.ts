import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { enqueueJob } from "@/platform/jobs";
import { drainJobs, enqueueDailyJobs } from "./jobs";

const noop = { "test.noop": async () => {} };

async function enqueueMany(n: number) {
  for (let i = 0; i < n; i++) await enqueueJob(db, { kind: "test.noop", dedupeKey: `noop:${i}` });
}

describe("разбор очереди за один вызов cron", () => {
  it("проходы идут, пока очередь не пуста: 60 задач — больше одного прохода по 25", async () => {
    await enqueueMany(60);
    const summary = await drainJobs(noop, { budgetMs: 15_000 });
    expect(summary).toMatchObject({ claimed: 60, done: 60, failed: 0 });
    expect(summary.passes).toBeGreaterThan(2);
    expect(await db.job.count({ where: { status: "PENDING" } })).toBe(0);
  });

  it("бюджет времени истёк — следующая задача не берётся даже посреди прохода", async () => {
    await enqueueMany(30);
    let t = 0;
    const clock = () => (t += 6_000); // каждая задача «заняла» 6 с
    const summary = await drainJobs(noop, { budgetMs: 15_000, clock });
    expect(summary).toMatchObject({ passes: 1, claimed: 2, done: 2 });
    // Не взятые задачи остались в очереди, а не RUNNING до снятия блокировки.
    expect(await db.job.count({ where: { status: "PENDING" } })).toBe(28);
    expect(await db.job.count({ where: { status: "RUNNING" } })).toBe(0);
  });

  it.each(["payments.pollPending", "files.cleanupOrphans"])("%s — раз в 10 минут: чаще не ставится, в новом окне ставится снова", async (kind) => {
    await enqueueDailyJobs(new Date("2026-10-31T10:00:00Z"));
    await enqueueDailyJobs(new Date("2026-10-31T10:09:00Z"));
    expect(await db.job.count({ where: { kind } })).toBe(1);
    await enqueueDailyJobs(new Date("2026-10-31T10:11:00Z"));
    expect(await db.job.count({ where: { kind } })).toBe(2);
  });

  it("стирание прежних удалённых черновиков ставится один раз, а не в каждом окне", async () => {
    await enqueueDailyJobs(new Date("2026-10-31T10:00:00Z"));
    await enqueueDailyJobs(new Date("2026-10-31T10:11:00Z"));
    expect(await db.job.count({ where: { kind: "requests.eraseDeletedDrafts" } })).toBe(1);
  });
});
