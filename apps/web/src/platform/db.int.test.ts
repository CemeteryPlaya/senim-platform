import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { connectWithoutLimits, db } from "./db";

/** Сроки соединения, как их видит сама база («0» — без срока). */
async function limits() {
  const [row] = await db.$queryRaw<{ statement: string; idle: string }[]>`
    SELECT current_setting('statement_timeout') AS "statement", current_setting('idle_in_transaction_session_timeout') AS "idle"`;
  return row;
}

describe("сроки запросов к базе", () => {
  it("запрос и брошенная транзакция web живут не дольше 30 с", async () => {
    expect(await limits()).toEqual({ statement: "30s", idle: "30s" });
  });

  it("клиент сида — без сроков: его транзакции идут до двух минут", async () => {
    const shared = globalThis as unknown as { prisma?: PrismaClient };
    const before = shared.prisma;
    connectWithoutLimits();
    try {
      expect(await limits()).toEqual({ statement: "0", idle: "0" });
    } finally {
      await db.$disconnect();
      shared.prisma = before;
    }
  });
});
