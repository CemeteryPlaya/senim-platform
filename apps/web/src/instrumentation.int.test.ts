import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { DocumentsPort } from "@/modules/deal-core";
import { documentsPort } from "@/modules/documents";
import { db } from "@/platform/db";
import { resetEnvCache } from "@/platform/env";
import { register } from "./instrumentation";

const registry = globalThis as unknown as { senimDocumentsPort?: DocumentsPort };
const runtime = process.env.NEXT_RUNTIME;

afterEach(() => {
  delete registry.senimDocumentsPort;
  if (runtime === undefined) delete process.env.NEXT_RUNTIME;
  else process.env.NEXT_RUNTIME = runtime;
});

/** Отказ старта: процесс завершается с кодом 1, причина — в журнале. Возвращает журнал. */
async function refusedStart(): Promise<string> {
  const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`process.exit(${code})`);
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    await expect(register()).rejects.toThrow("process.exit(1)");
    return log.mock.calls.flat().join("\n");
  } finally {
    exit.mockRestore();
    log.mockRestore();
  }
}

/** Выполняет fn с клиентом базы, направленным на порт 127.0.0.1, где базы нет. */
async function withDatabaseAt(port: number, fn: () => Promise<void>): Promise<void> {
  const global = globalThis as unknown as { prisma?: PrismaClient };
  const saved = { client: global.prisma, url: process.env.DATABASE_URL };
  delete global.prisma;
  process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${port}/senim_v2web_test`;
  resetEnvCache();
  try {
    await fn();
  } finally {
    await db.$disconnect();
    global.prisma = saved.client;
    process.env.DATABASE_URL = saved.url;
    resetEnvCache();
  }
}

describe("instrumentation.register", () => {
  it("на сервере Node регистрирует порт документов для deal-core", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    await register();
    expect(registry.senimDocumentsPort).toBe(documentsPort);
  });

  it("неверные переменные окружения завершают процесс на старте, а не первый запрос; порты не регистрируются", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    const saved = process.env.STAND_ACCESS_PASSWORD;
    process.env.STAND_ACCESS_PASSWORD = "короткий";
    resetEnvCache();
    try {
      expect(await refusedStart()).toContain("STAND_ACCESS_PASSWORD");
      expect(registry.senimDocumentsPort).toBeUndefined();
    } finally {
      if (saved === undefined) delete process.env.STAND_ACCESS_PASSWORD;
      else process.env.STAND_ACCESS_PASSWORD = saved;
      resetEnvCache();
    }
  });

  it("первый старт записывает режим базы (APP_ENV не prod — stand)", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    await register();
    expect(await db.deploymentMode.findMany({ select: { id: true, mode: true } })).toEqual([{ id: 1, mode: "stand" }]);
  });

  it("база боевого режима завершает процесс стенда с причиной; порты не регистрируются", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    await db.deploymentMode.create({ data: { mode: "prod" } });
    expect(await refusedStart()).toContain("база боевого режима: запуск в режиме стенда запрещён");
    expect(registry.senimDocumentsPort).toBeUndefined();
  });

  it("база недоступна: режим не проверить — процесс завершается, а не пропускает проверку", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    await withDatabaseAt(1, async () => {
      expect(await refusedStart()).toMatch(/не удалось проверить режим базы.*P1001/);
      expect(registry.senimDocumentsPort).toBeUndefined();
    });
  });

  it.each([
    { base: "принимает соединение и молчит", greeting: null, seconds: 5, reason: "Connection terminated due to connection timeout" },
    // Ответ PostgreSQL на вход: AuthenticationOk и ReadyForQuery.
    { base: "впускает и не отвечает на запрос", greeting: Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]), seconds: 10, reason: "база не ответила за 10 с" },
  ])("база $base: через $seconds секунд процесс завершается с причиной", async ({ greeting, seconds, reason }) => {
    process.env.NEXT_RUNTIME = "nodejs";
    const sockets: Socket[] = [];
    const silent = createServer((socket) => {
      sockets.push(socket);
      socket.once("data", () => {
        if (!greeting) return silent.emit("unanswered");
        socket.once("data", () => silent.emit("unanswered"));
        socket.write(greeting);
      });
    });
    const unanswered = once(silent, "unanswered");
    await once(silent.listen(0, "127.0.0.1"), "listening");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await withDatabaseAt((silent.address() as AddressInfo).port, async () => {
        const refused = refusedStart();
        await unanswered;
        await vi.advanceTimersByTimeAsync(seconds * 1000);
        expect(await refused).toContain(`не удалось проверить режим базы (${reason})`);
        sockets.forEach((socket) => socket.destroy());
      });
    } finally {
      vi.useRealTimers();
      sockets.forEach((socket) => socket.destroy());
      silent.close();
    }
  });

  it("в Edge ничего не регистрирует", async () => {
    process.env.NEXT_RUNTIME = "edge";
    await register();
    expect(registry.senimDocumentsPort).toBeUndefined();
  });
});
