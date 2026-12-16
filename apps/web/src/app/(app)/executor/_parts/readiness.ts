import "server-only";
import { countOwnPublishedWorks, getOwnProfile } from "@/modules/companies";
import { getOwnKyc, getOwnPayout, type CurrentUser } from "@/modules/identity";
import { listMyOffers } from "@/modules/requests";
import { logger } from "@/platform/logger";
import type { MasterDocsInput, ReadinessInput } from "../../_home/master-home";

/** Уже начатые чтения экрана, которые готовность берёт, а не повторяет. */
export type ReadinessKnown = {
  /** Свои предложения (`listMyOffers`): главная мастера читает их ради встречных цен — второй раз не читаем. */
  offers?: Promise<readonly unknown[]>;
};

/** Проверка документов и счёт для оплаты (identity); сбой чтения — «неизвестно» (`null`), экран остаётся. */
async function docsOf(user: CurrentUser): Promise<MasterDocsInput | null> {
  try {
    const [kyc, payout] = await Promise.all([getOwnKyc(user), getOwnPayout(user)]);
    return { kyc: kyc.state, payoutSet: payout.last4 !== null };
  } catch (error) {
    logger.warn("readiness documents failed", { error });
    return null;
  }
}

/** Одно чтение готовности: сбой — `null` только в своём поле и `logger.warn`. */
async function orNull<T>(what: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    logger.warn("readiness read failed", { what, error });
    return null;
  }
}

/**
 * Данные готовности профиля мастера (спека 2026-12-15, §4.5) — общие для главной мастера и вкладки «Профиль»: документы и
 * счёт, «О себе», число опубликованных работ, «назвал цену» — одним `Promise.all`. Расчёт — `masterReadiness`
 * (`_home/master-home.ts`). Главная передаёт уже начатое чтение своих предложений (`known.offers`): `listMyOffers` и
 * identity читаются по одному разу.
 */
export async function readinessInput(user: CurrentUser, known: ReadinessKnown = {}): Promise<ReadinessInput> {
  const [docs, about, publishedWorks, offered] = await Promise.all([
    docsOf(user),
    orNull("about", async () => (await getOwnProfile(user)).about),
    orNull("works", () => countOwnPublishedWorks(user)),
    orNull("offers", async () => (await (known.offers ?? listMyOffers(user))).length > 0),
  ]);
  return { docs, about, publishedWorks, offered };
}
