import type { CurrentUser } from "@/modules/identity";
import { db } from "@/platform/db";
import { enforceRateLimit } from "@/platform/rate-limit";
import { isGuideKey, type GuideKey } from "./keys";

/**
 * Отметки подсказок человека (спека 2026-12-15, §4.6, R7): таблица `GuideMark` базы web, строка на ключ. Событие аудита не
 * пишется: это не сделка и не заявка. Права проверяет вызывающий (server action — requireUser первой строкой).
 */

export type GuideState = {
  marks: ReadonlySet<GuideKey>;
  /** Время самой ранней отметки: «Готово» выдаётся только за события после неё (R11). null — отметок нет. */
  firstAt: Date | null;
};

/** Отметки на человека: знакомство, 9 сценариев, «Готово» по сделкам, выключатель — единицы и десятки строк. */
const RATE = { limit: 60, windowSec: 60 };

/**
 * Все отметки человека одним запросом — единственное чтение отметок на экране. Строки вне перечня ключей (сценарий убран,
 * ручная правка) отбрасываются и не участвуют в `firstAt`.
 */
export async function guideState(userId: string): Promise<GuideState> {
  const rows = await db.guideMark.findMany({ where: { userId }, select: { key: true, createdAt: true } });
  const marks = new Set<GuideKey>();
  let firstAt: Date | null = null;
  for (const row of rows) {
    if (!isGuideKey(row.key)) continue;
    marks.add(row.key);
    if (firstAt === null || row.createdAt < firstAt) firstAt = row.createdAt;
  }
  return { marks, firstAt };
}

/** Ставит отметку. Повтор (двойное «Понятно», вторая вкладка) безопасен: строка уже есть — ничего не меняется. */
export async function markGuide(user: Pick<CurrentUser, "id">, key: GuideKey): Promise<void> {
  await enforceRateLimit(`guides:${user.id}`, RATE);
  await db.guideMark.createMany({ data: [{ userId: user.id, key }], skipDuplicates: true });
}

/** Снимает «Не показывать подсказки» («Показывать подсказки снова»). Других отметок не снимает; лимит — общий с markGuide. */
export async function unmarkGuide(user: Pick<CurrentUser, "id">, key: "guides:off"): Promise<void> {
  await enforceRateLimit(`guides:${user.id}`, RATE);
  await db.guideMark.deleteMany({ where: { userId: user.id, key } });
}
