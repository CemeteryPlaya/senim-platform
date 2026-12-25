import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, transaction } from "@/platform/db";
import { resetEnvCache } from "@/platform/env";
import { runDueJobs } from "@/platform/jobs";
import { enqueueDailyJobs, jobHandlers } from "@/jobs";
import { makeClient } from "../../../test/factories";
import { ORPHAN_AGE_MS, removeOrphans } from "./cleanup";
import { createUpload, openUploadToken, receiveLocalUpload, saveFile, storage } from "./index";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "senim-cleanup-"));
  process.env.STORAGE_PROVIDER = "local";
  process.env.STORAGE_LOCAL_DIR = dir;
  resetEnvCache();
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const jpeg = () => sharp({ create: { width: 64, height: 48, channels: 3, background: "#cccccc" } }).jpeg().toBuffer();
const age = (id: string, ms: number) => db.storedFile.update({ where: { id }, data: { createdAt: new Date(Date.now() - ms) } });

describe("files.cleanupOrphans", () => {
  it("удаляет только неприкреплённые файлы старше суток — запись и байты", async () => {
    const client = await makeClient();
    const old = await saveFile({ purpose: "REQUEST_ROOM", bytes: await jpeg(), uploadedById: client.id });
    const fresh = await saveFile({ purpose: "REQUEST_ROOM", bytes: await jpeg(), uploadedById: client.id });
    const attached = await saveFile({ purpose: "REQUEST_ROOM", bytes: await jpeg(), uploadedById: client.id });
    const request = await db.request.create({ data: { clientId: client.id, mode: "TENDER" } });
    await db.storedFile.update({ where: { id: attached.id }, data: { requestId: request.id } });
    await age(old.id, ORPHAN_AGE_MS + 60_000);
    await age(attached.id, ORPHAN_AGE_MS + 60_000);

    const now = new Date();
    await enqueueDailyJobs(now);
    await enqueueDailyJobs(now); // повтор в том же окне не ставит вторую задачу
    expect(await db.job.count({ where: { kind: "files.cleanupOrphans" } })).toBe(1);
    await runDueJobs(jobHandlers);
    expect(await db.job.findFirstOrThrow({ where: { kind: "files.cleanupOrphans" } })).toMatchObject({ status: "DONE" });

    const left = (await db.storedFile.findMany({ select: { id: true } })).map((f) => f.id).sort();
    expect(left).toEqual([fresh.id, attached.id].sort());
    expect(await (await storage()).get(old.storageKey)).toBeNull();
    expect(await (await storage()).get(attached.storageKey)).not.toBeNull();
  });

  it("заодно убирает брошенные загрузки local старше двух часов; свежую ещё могут подтвердить — остаётся", async () => {
    const client = await makeClient();
    const staged = async (hoursAgo: number) => {
      const { token } = await createUpload(client, { purpose: "REQUEST_ROOM", contentType: "image/jpeg", size: 3 });
      await receiveLocalUpload(client, { token, body: new Blob([new Uint8Array([1, 2, 3])]).stream() });
      const { stagingKey } = openUploadToken(token)!;
      const at = new Date(Date.now() - hoursAgo * 60 * 60 * 1000);
      await utimes(path.join(dir, stagingKey), at, at);
      return stagingKey;
    };
    const stale = await staged(3);
    const fresh = await staged(1);

    await enqueueDailyJobs();
    await runDueJobs(jobHandlers);

    expect(await (await storage()).get(stale)).toBeNull();
    expect(await (await storage()).get(fresh)).not.toBeNull();
  });

  it("saveFile в транзакции: откат не оставляет записи файла", async () => {
    await db
      .$transaction(async (tx) => {
        await saveFile({ purpose: "DOCUMENT", bytes: new TextEncoder().encode("%PDF-1.7\n%%EOF\n"), tx });
        throw new Error("сбой после сохранения");
      })
      .catch(() => undefined);
    expect(await db.storedFile.count()).toBe(0);
  });
});

describe("removeOrphans: пачками до пустой выборки", () => {
  const orphans = (count: number, provider = "local") =>
    db.storedFile.createMany({
      data: Array.from({ length: count }, (_, n) => ({
        storageKey: `request_room/2026/10/${provider}-${n}.jpg`,
        provider,
        purpose: "REQUEST_ROOM" as const,
        contentType: "image/jpeg",
        size: 1,
        sha256: "x",
        createdAt: new Date(Date.now() - ORPHAN_AGE_MS - 60_000),
      })),
    });
  const quietLog = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn() });
  /** Часы стоят: бюджет времени не кончается, сколько бы ни шёл тест. */
  const noHurry = { clock: () => 0 };

  it("накопилось больше пачки — уходит за один запуск", async () => {
    await orphans(401);
    expect(await removeOrphans(quietLog(), noHurry)).toBe(401);
    expect(await db.storedFile.count()).toBe(0);
  });

  it("файлы ненастроенного хранилища: запись остаётся, каждый пробуется один раз за запуск, остальные уходят", async () => {
    await orphans(201, "vercel-blob");
    await orphans(2);
    const log = quietLog();

    expect(await removeOrphans(log, noHurry)).toBe(2);

    expect(log.warn).toHaveBeenCalledTimes(201);
    expect(await db.storedFile.groupBy({ by: ["provider"], _count: true })).toEqual([{ provider: "vercel-blob", _count: 201 }]);
  });

  it("на файл как раз ставят ссылку с другой стороны (визуализация) — файл, байты и ссылка остаются", async () => {
    const client = await makeClient();
    const file = await saveFile({ purpose: "REQUEST_ROOM", bytes: await jpeg(), uploadedById: client.id });
    await age(file.id, ORPHAN_AGE_MS + 60_000);
    const request = await db.request.create({ data: { clientId: client.id, mode: "TENDER" } });
    let cleaning: Promise<number> | undefined;
    const visualization = await transaction(async (tx) => {
      const created = await tx.visualization.create({ data: { requestId: request.id, sourceFileId: file.id, prompt: "кухня" } });
      cleaning = removeOrphans(quietLog(), noHurry);
      // Чистка успевает дойти до файла, пока ссылка ещё не закоммичена.
      await new Promise((resolve) => setTimeout(resolve, 500));
      return created;
    });

    expect(await cleaning).toBe(0);
    expect((await db.visualization.findUniqueOrThrow({ where: { id: visualization.id } })).sourceFileId).toBe(file.id);
    expect(await (await storage()).get(file.storageKey)).not.toBeNull();
  });

  it("время вышло — остаток следующему запуску", async () => {
    await orphans(5);
    let now = 0;
    const clock = () => (now += 4_000); // каждый файл «занял» 4 с, бюджет — 10 с
    expect(await removeOrphans(quietLog(), { clock })).toBe(2);
    expect(await removeOrphans(quietLog(), noHurry)).toBe(3);
  });
});
