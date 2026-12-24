import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { recordAudit, scopeHistory, SYSTEM } from "@/modules/audit";
import { db } from "@/platform/db";
import { enqueueJob, PermanentJobError, runDueJobs, runJobNow } from "@/platform/jobs";
import { hitRateLimit } from "@/platform/rate-limit";
import { decryptPii, encryptPii, hashPii } from "@/platform/crypto";

describe("журнал аудита", () => {
  it("хранит историю корня по порядку", async () => {
    for (const action of ["deal.created", "deal.signed"]) {
      await recordAudit(db, { actor: SYSTEM("test"), action, entity: { type: "deal", id: "d1" }, scope: "deal:d1" });
    }
    expect((await scopeHistory("deal:d1")).map((e) => e.action)).toEqual(["deal.created", "deal.signed"]);
  });

  it("запрещает изменение и удаление записей на уровне БД", async () => {
    await recordAudit(db, { actor: SYSTEM("test"), action: "x.done", entity: { type: "x", id: "1" } });
    await expect(db.auditEvent.updateMany({ data: { action: "x.forged" } })).rejects.toThrow(/append-only/);
    await expect(db.auditEvent.deleteMany()).rejects.toThrow(/append-only/);
  });
});

describe("фоновые задачи", () => {
  it("не создаёт дубль по dedupeKey и выполняет задачу один раз", async () => {
    const calls: unknown[] = [];
    await enqueueJob(db, { kind: "test.echo", payload: { n: 1 }, dedupeKey: "echo-1" });
    await enqueueJob(db, { kind: "test.echo", payload: { n: 1 }, dedupeKey: "echo-1" });

    const summary = await runDueJobs({ "test.echo": async (p) => void calls.push(p) });

    expect(summary).toMatchObject({ claimed: 1, done: 1 });
    expect(calls).toEqual([{ n: 1 }]);
    expect(await runDueJobs({ "test.echo": async (p) => void calls.push(p) })).toMatchObject({ claimed: 0 });
  });

  it("откладывает упавшую задачу на повтор, а после последней попытки помечает FAILED", async () => {
    await enqueueJob(db, { kind: "test.boom", maxAttempts: 2 });
    const boom = { "test.boom": async () => Promise.reject(new Error("сбой")) };

    expect(await runDueJobs(boom)).toMatchObject({ retried: 1 });
    await db.job.updateMany({ data: { runAt: new Date(0) } });
    expect(await runDueJobs(boom)).toMatchObject({ failed: 1 });
    expect((await db.job.findFirstOrThrow()).status).toBe("FAILED");
  });

  it("после дедлайна задача не берётся и остаётся в очереди", async () => {
    await enqueueJob(db, { kind: "test.echo", dedupeKey: "late" });
    const calls: unknown[] = [];
    const now = Date.now();
    expect(await runDueJobs({ "test.echo": async (p) => void calls.push(p) }, { deadline: now - 1, clock: () => now })).toMatchObject({ claimed: 0 });
    expect(calls).toEqual([]);
    expect((await db.job.findFirstOrThrow()).status).toBe("PENDING");
  });

  it("в lastError и в журнал не попадают ИИН, телефон и аргументы запроса Prisma", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const prisma = new Prisma.PrismaClientKnownRequestError("Unique constraint failed: phone +77001234567", { code: "P2002", clientVersion: "7" });
    await enqueueJob(db, { kind: "test.pii", maxAttempts: 2, dedupeKey: "pii" });
    await enqueueJob(db, { kind: "test.prisma", maxAttempts: 1, dedupeKey: "prisma" });
    const handlers = {
      "test.pii": async () => Promise.reject(new Error("ИИН 900101300123, телефон 8 700 123 45 67, заявка 42")),
      "test.prisma": async () => Promise.reject(prisma),
    };

    expect(await runDueJobs(handlers)).toMatchObject({ retried: 1, failed: 1 });

    const pii = await db.job.findFirstOrThrow({ where: { kind: "test.pii" } });
    expect(pii.lastError).toBe("ИИН [скрыто], телефон [скрыто], заявка 42");
    expect((await db.job.findFirstOrThrow({ where: { kind: "test.prisma" } })).lastError).toBe("PrismaClientKnownRequestError P2002");
    const logged = [...warn.mock.calls, ...error.mock.calls].map((c) => String(c[0])).join("\n");
    expect(logged).toMatch(/заявка 42/);
    expect(logged).not.toMatch(/900101300123|123 45 67|7001234567|Unique constraint/);
    vi.restoreAllMocks();
  });

  it("PermanentJobError — повтор не поможет: FAILED с первой попытки и запись ERROR", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await enqueueJob(db, { kind: "test.permanent", maxAttempts: 5 });

    expect(await runDueJobs({ "test.permanent": async () => Promise.reject(new PermanentJobError("шлюз запретил")) })).toEqual({
      claimed: 1,
      done: 0,
      retried: 0,
      failed: 1,
    });

    expect(await db.job.findFirstOrThrow()).toMatchObject({ status: "FAILED", attempts: 1, lastError: "шлюз запретил", finishedAt: expect.any(Date) });
    expect(error.mock.calls.map((c) => JSON.parse(String(c[0])) as unknown)).toMatchObject([{ msg: "job failed", kind: "test.permanent", attempt: 1 }]);
    vi.restoreAllMocks();
  });

  it("обработчик закончил, а запись DONE не прошла — задача не ставится на повтор: осталась RUNNING, в журнале ERROR, проход идёт дальше", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await enqueueJob(db, { kind: "test.echo", dedupeKey: "first", runAt: new Date(0) });
    await enqueueJob(db, { kind: "test.echo", dedupeKey: "second" });
    const update = vi.spyOn(db.job, "update").mockRejectedValueOnce(new Error("statement timeout"));
    const handler = vi.fn(async () => {});

    expect(await runDueJobs({ "test.echo": handler })).toEqual({ claimed: 2, done: 1, retried: 0, failed: 0 });
    update.mockRestore();

    expect(handler).toHaveBeenCalledTimes(2);
    expect(await db.job.findUniqueOrThrow({ where: { dedupeKey: "first" } })).toMatchObject({ status: "RUNNING", attempts: 1 });
    expect(await db.job.findUniqueOrThrow({ where: { dedupeKey: "second" } })).toMatchObject({ status: "DONE" });
    expect(error.mock.calls.map((c) => JSON.parse(String(c[0])) as unknown)).toMatchObject([{ msg: "job done but not recorded", kind: "test.echo", attempt: 1 }]);
    vi.restoreAllMocks();
  });

  describe("зависшая задача (процесс убит посередине)", () => {
    const hang = (over: { attempts: number; lockedMinutesAgo: number }) =>
      db.job.create({
        data: {
          kind: "test.hung",
          status: "RUNNING",
          maxAttempts: 3,
          attempts: over.attempts,
          lockedAt: new Date(Date.now() - over.lockedMinutesAgo * 60_000),
        },
      });

    it("попытки кончились — FAILED с записью ERROR, обработчик не вызывается", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const job = await hang({ attempts: 3, lockedMinutesAgo: 11 });
      const handler = vi.fn(async () => {});

      expect(await runDueJobs({ "test.hung": handler })).toEqual({ claimed: 0, done: 0, retried: 0, failed: 1 });

      expect(handler).not.toHaveBeenCalled();
      expect(await db.job.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
        status: "FAILED",
        attempts: 3,
        finishedAt: expect.any(Date),
        lastError: expect.stringContaining("зависла"),
      });
      expect(error.mock.calls.map((c) => JSON.parse(String(c[0])) as unknown)).toMatchObject([{ msg: "job failed", jobId: job.id, kind: "test.hung", attempt: 3 }]);
      expect(await runDueJobs({ "test.hung": handler })).toMatchObject({ failed: 0 });
      vi.restoreAllMocks();
    });

    it("попытки остались — берётся заново", async () => {
      await hang({ attempts: 2, lockedMinutesAgo: 11 });
      const handler = vi.fn(async () => {});
      expect(await runDueJobs({ "test.hung": handler })).toMatchObject({ claimed: 1, done: 1, failed: 0 });
      expect(await db.job.findFirstOrThrow()).toMatchObject({ status: "DONE", attempts: 3 });
    });

    it("свежая блокировка — задача ещё в работе, её не трогают даже на последней попытке", async () => {
      await hang({ attempts: 3, lockedMinutesAgo: 9 });
      await hang({ attempts: 1, lockedMinutesAgo: 9 });
      const handler = vi.fn(async () => {});
      expect(await runDueJobs({ "test.hung": handler })).toEqual({ claimed: 0, done: 0, retried: 0, failed: 0 });
      expect(handler).not.toHaveBeenCalled();
      expect(await db.job.count({ where: { status: "RUNNING" } })).toBe(2);
    });
  });

  it("задача без обработчика сразу FAILED", async () => {
    await enqueueJob(db, { kind: "test.unknown" });
    expect(await runDueJobs({})).toMatchObject({ failed: 1 });
  });

  it("runJobNow: своя задача по dedupeKey — сразу, один раз даже при двух параллельных вызовах; сбой — повтор очередью", async () => {
    const calls: unknown[] = [];
    await enqueueJob(db, { kind: "test.echo", payload: { n: 7 }, dedupeKey: "now-1", runAt: new Date(Date.now() + 3600_000) });
    const echo = { "test.echo": async (p: unknown) => void calls.push(p) };
    expect(await Promise.all([runJobNow(echo, "now-1"), runJobNow(echo, "now-1")])).toEqual(expect.arrayContaining([true, false]));
    expect(calls).toEqual([{ n: 7 }]);
    expect(await db.job.findFirstOrThrow({ where: { dedupeKey: "now-1" } })).toMatchObject({ status: "DONE", attempts: 1 });
    expect(await runJobNow(echo, "нет-такой")).toBe(false);

    await enqueueJob(db, { kind: "test.boom", dedupeKey: "now-2", maxAttempts: 3 });
    expect(await runJobNow({ "test.boom": async () => Promise.reject(new Error("сбой")) }, "now-2")).toBe(true);
    const failed = await db.job.findFirstOrThrow({ where: { dedupeKey: "now-2" } });
    expect(failed).toMatchObject({ status: "PENDING", attempts: 1, lastError: "сбой" });
    expect(failed.runAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe("лимит частоты", () => {
  it("пропускает limit попыток в окне и блокирует следующую", async () => {
    const rule = { limit: 3, windowSec: 60 };
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await hitRateLimit("otp:+77000000001", rule)).allowed);
    expect(results).toEqual([true, true, true, false]);
  });

  it("параллельные попытки считаются атомарно", async () => {
    const rule = { limit: 5, windowSec: 60 };
    const results = await Promise.all(Array.from({ length: 10 }, () => hitRateLimit("login:ip", rule)));
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });
});

describe("шифрование ИИН", () => {
  it("расшифровывает зашифрованное и даёт стабильный хэш для поиска", () => {
    const sealed = encryptPii("900101300123");
    expect(sealed).not.toContain("900101300123");
    expect(decryptPii(sealed)).toBe("900101300123");
    expect(hashPii("900101300123")).toBe(hashPii("900101300123"));
  });
});
