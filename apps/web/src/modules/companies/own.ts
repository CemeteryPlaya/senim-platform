import "server-only";
import { ru } from "@/i18n/ru";
import type { CurrentUser } from "@/modules/identity";
import type { Db } from "@/platform/db";
import { fail } from "@/platform/errors";
import { NAME_MASK_SELECT } from "./catalog";
import { maskPublicText } from "./mask";
import { isKnownCity } from "./public-city";

/** Исполнитель, действующий над своим профилем и портфолио. Подтверждения оператора не требуется: профиль заполняют до проверки. */
export function requireExecutor(user: CurrentUser): { executorId: string } {
  if (user.role !== "EXECUTOR" || !user.executor) return fail.forbidden(ru.companies.errors.executorOnly);
  return { executorId: user.executor.id };
}

/**
 * Публичный текст исполнителя без контактов, без наименования ТОО/ИП целиком (maskIdentity) и без отдельных
 * слов ФИО подписанта из профиля и владельца аккаунта (maskNameWords).
 */
export async function sanitizePublicText(client: Db, executorId: string, text: string): Promise<{ text: string; masked: boolean }> {
  const profile = await client.executorProfile.findUniqueOrThrow({
    where: { id: executorId },
    select: NAME_MASK_SELECT,
  });
  return maskPublicText(text, profile);
}

/**
 * Город мастера на записи: контакты, наименование или ФИО в нём — отказ у поля, а не маска (в отличие от «о себе», рядом с
 * названием города сказать нечего).
 */
export async function ownCity(client: Db, executorId: string, city: string): Promise<string> {
  if (isKnownCity(city)) return city;
  const clean = await sanitizePublicText(client, executorId, city);
  const { cityOnly } = ru.companies.address.errors;
  return clean.masked ? fail.validation(cityOnly, { fieldErrors: { city: [cityOnly] } }) : clean.text;
}

/** Все переданные типы мебели существуют и включены оператором. */
export async function assertActiveFurnitureTypes(client: Db, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const found = await client.furnitureType.count({ where: { id: { in: [...ids] }, active: true } });
  if (found !== ids.length) fail.validation(ru.companies.errors.unknownFurnitureType);
}
