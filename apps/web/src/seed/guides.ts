import type { PrismaClient } from "@/generated/prisma/client";
import type { GuideKey } from "@/modules/guides";

const OFF: GuideKey = "guides:off";

/**
 * «Не показывать подсказки» засеянным людям (спека 2026-12-15, R10): e2e, съёмка экранов и свежий стенд не упираются в
 * знакомство и подсказки. Только свежий сид (seed, reseed): живые люди на стенде, который не пересевают, подсказки видят.
 * Идемпотентно; номера без строки User пропускаются. Возвращает число новых отметок.
 */
export async function markSeededGuidesOff(db: PrismaClient, phones: readonly string[]): Promise<number> {
  if (phones.length === 0) return 0;
  const users = await db.user.findMany({ where: { phone: { in: [...phones] } }, select: { id: true } });
  const { count } = await db.guideMark.createMany({ data: users.map((u) => ({ userId: u.id, key: OFF })), skipDuplicates: true });
  return count;
}
