import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pruneStaleUploads, STALE_UPLOAD_MS } from "./cleanup";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, rm: vi.fn(real.rm) };
});
const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn() };

const NOW = Date.UTC(2026, 11, 23, 12);
const MINUTE = 60_000;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "senim-uploads-"));
});
afterEach(async () => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function put(key: string, at: number) {
  const full = path.join(dir, key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, "x");
  await utimes(full, at / 1000, at / 1000);
}

describe("брошенные загрузки в local", () => {
  it("уходят только старше двух часов и только из uploads/ — в том числе при APP_ENV=prod", async () => {
    vi.stubEnv("APP_ENV", "prod");
    await put("uploads/stale", NOW - STALE_UPLOAD_MS - MINUTE);
    await put("uploads/stale.part", NOW - STALE_UPLOAD_MS - MINUTE); // процесс упал посреди приёма
    await put("uploads/fresh", NOW - STALE_UPLOAD_MS + MINUTE);
    const lastYear = NOW - 365 * 24 * 60 * MINUTE;
    for (const key of ["request_room/2025/12/photo.jpg", "document/2025/12/offer.pdf", "seed.txt"]) await put(key, lastYear);

    expect(await pruneStaleUploads(dir, log, NOW)).toMatchObject({ removed: 2, kept: 1 });

    const left = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name);
    expect(left.sort()).toEqual(["fresh", "offer.pdf", "photo.jpg", "seed.txt"]);
  });

  it("ещё никто ничего не загружал (папки нет) — не ошибка", async () => {
    expect(await pruneStaleUploads(dir, log, NOW)).toMatchObject({ removed: 0 });
  });

  it("файл, который не удаляется, остаётся с предупреждением и не мешает остальным", async () => {
    for (const name of ["a", "b", "c", "d"]) await put(`uploads/${name}`, NOW - STALE_UPLOAD_MS - MINUTE);
    const denied = Object.assign(new Error("нет прав"), { code: "EPERM" });
    const { rm: real } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    vi.mocked(rm).mockImplementation(async (target, options) => {
      if (path.basename(String(target)) === "b") throw denied;
      return real(target, options);
    });

    expect(await pruneStaleUploads(dir, log, NOW)).toMatchObject({ removed: 3, kept: 1 });

    vi.mocked(rm).mockImplementation(real);
    expect(await readdir(path.join(dir, "uploads"))).toEqual(["b"]);
    expect(log.warn.mock.calls).toEqual([["files.cleanup.delete_failed", { key: "b", error: denied }]]);
  });
});
