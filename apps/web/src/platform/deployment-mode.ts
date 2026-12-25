import type { PrismaClient } from "@/generated/prisma/client";
import { db, Prisma, transaction, type Tx } from "./db";
import { errorMessage, logger } from "./logger";

/**
 * Режим закреплён в самой базе (спека docs/superpowers/specs/2026-12-17-prod-launch-design.md, §4.3): таблица `DeploymentMode`,
 * одна строка — `stand` или `prod`. Её пишет первый старт web (instrumentation.ts) или сид стенда (prisma/seed.ts), дальше
 * она только сверяется: стенд с кодами на экране не поднимется на боевой базе, prod — на базе стенда. Одной переменной
 * окружения это не обойти.
 */

/** Стартовые справочники новой боевой базы: сида там нет. Что в них — решает вызывающий, платформа вертикалей не знает. */
type FillEmptyProd = (tx: Tx) => Promise<void>;

const STAND_BASE = "база стенда: в prod нужна пустая база";
const PROD_BASE = "база боевого режима: запуск в режиме стенда запрещён";
const UNMARKED_BASE = "база не пуста и без метки режима: в prod нужна пустая база";

const ROW = { id: 1 };

/** Срок всей проверки: один запрос web может идти 30 с, а у сида срока нет (db.ts) — старт столько не ждёт. */
const CHECK_TIMEOUT_MS = 10_000;

/** Пустая база: нет ни пользователей, ни справочника. По ней решают и prod без метки, и сид стенда. */
export async function isDatabaseEmpty(client: Pick<PrismaClient, "user" | "furnitureType">): Promise<boolean> {
  return (await client.user.count()) === 0 && (await client.furnitureType.count()) === 0;
}

/**
 * Сверяет режим базы с APP_ENV; в базу без метки пишет её. Prod помечает только пустую базу: старый стенд без метки боевым
 * не становится; вместе с меткой в неё пишутся стартовые справочники (`fillEmptyProd`). Сбой запроса — ошибка с причиной: без ответа базы режим неизвестен, запускаться нельзя.
 */
export async function assertDeploymentMode(appEnv: "dev" | "staging" | "prod", fillEmptyProd: FillEmptyProd): Promise<void> {
  const mode = appEnv === "prod" ? "prod" : "stand";
  let marked: string | null;
  try {
    marked = await withDeadline(readOrWriteMark(mode, fillEmptyProd));
  } catch (error) {
    if (!isTableMissing(error)) throw new Error(`не удалось проверить режим базы (${errorMessage(error)}): нужна доступная база web`, { cause: error });
    const hint = "в базе нет таблицы DeploymentMode: примените миграции (npx prisma migrate deploy)";
    if (appEnv !== "dev") throw new Error(hint, { cause: error });
    // Разработка и e2e поднимают сервер и до миграций. Боевой такая база быть не может: prod без таблицы не стартует.
    logger.warn("deployment_mode.table_missing", { hint });
    return;
  }
  if (marked === null) throw new Error(UNMARKED_BASE);
  if (marked !== mode) throw new Error(mode === "prod" ? STAND_BASE : PROD_BASE);
}

async function readOrWriteMark(mode: "stand" | "prod", fillEmptyProd: FillEmptyProd): Promise<string | null> {
  return (await readMark()) ?? (await writeMark(mode, fillEmptyProd));
}

async function withDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`база не ответила за ${CHECK_TIMEOUT_MS / 1000} с`)), CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function readMark(): Promise<string | null> {
  return (await db.deploymentMode.findUnique({ where: ROW }))?.mode ?? null;
}

/**
 * INSERT … ON CONFLICT DO NOTHING, затем чтение: из одновременных первых стартов пишет один, остальные сверяются с его
 * строкой. Справочники prod создаёт только тот, кто записал метку, в той же транзакции: метка и справочники — всё или ничего.
 * null — метки нет и ставить её нельзя: prod на непустой базе.
 */
async function writeMark(mode: "stand" | "prod", fillEmptyProd: FillEmptyProd): Promise<string | null> {
  const recorded = await transaction(async (tx) => {
    if (mode === "prod" && !(await isDatabaseEmpty(tx))) return false;
    const { count } = await tx.deploymentMode.createMany({ data: { ...ROW, mode }, skipDuplicates: true });
    if (count === 0) return false;
    if (mode === "prod") await fillEmptyProd(tx);
    return true;
  });
  if (recorded) logger.info("deployment_mode.recorded", { mode });
  return readMark();
}

/** P2021 — таблицы нет в базе. */
function isTableMissing(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021";
}
