import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { env } from "./env";

export { Prisma };
export type Tx = Prisma.TransactionClient;
/** Клиент или транзакция: сервисы принимают любой из них. */
export type Db = PrismaClient | Tx;

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/** Сроки web (мс): зависшая база не держит запрос человека вечно. Наши запросы короче, транзакция — до 15 с (transaction). */
const WEB_LIMITS = { connectionTimeoutMillis: 5_000, statement_timeout: 30_000, idle_in_transaction_session_timeout: 30_000 };

function createClient(limits: Partial<typeof WEB_LIMITS> = WEB_LIMITS) {
  const adapter = new PrismaPg({ connectionString: env().DATABASE_URL, ...limits });
  return new PrismaClient({ adapter });
}

/** Ленивый клиент: соединение создаётся при первом запросе, а не при импорте (сборка без БД). */
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    globalForPrisma.prisma ??= createClient();
    const value = Reflect.get(globalForPrisma.prisma, prop);
    return typeof value === "function" ? value.bind(globalForPrisma.prisma) : value;
  },
});

/**
 * Общий клиент без сроков — для сида: его транзакции идут до двух минут (src/seed/seed.ts). Сид и сервисы, которые он
 * зовёт, берут один `db`, поэтому вызывается до первого запроса.
 */
export function connectWithoutLimits(): void {
  globalForPrisma.prisma = createClient({});
}

/**
 * Блокирует строку сделки до конца транзакции (SELECT … FOR UPDATE). Все изменения сделки —
 * deal-core, payments, documents — берут её первой, поэтому идут по очереди. false — сделки нет.
 */
export async function lockDealRow(tx: Tx, dealId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Deal" WHERE "id" = ${dealId} FOR UPDATE`;
  return rows.length > 0;
}

/** Нарушение уникального индекса (P2002): параллельный повтор того же действия — вызывающий отвечает CONFLICT. */
export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** Транзакция с уровнем изоляции по умолчанию (READ COMMITTED) и разумными таймаутами. */
export function transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.$transaction(fn, { maxWait: 5_000, timeout: 15_000 });
}
