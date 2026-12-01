import "server-only";
import { setPortfolioConsent } from "@/modules/companies";
import { setDealShowcase, type ShowcaseInput } from "@/modules/deal-core";
import type { CurrentUser } from "@/modules/identity";
import { isAppError } from "@/platform/errors";
import { isEnabled } from "@/platform/features";

/**
 * Сохранить выбор покупателя «что видно в профиле мастера» (экран выбора и отзыв). При флаге dealPortfolio «фото: да/нет»
 * сначала проходит через согласие на портфолио модуля companies (`setPortfolioConsent`, как ConsentForm v1): это та же
 * запись `DealShowcase.photos`, но модуль ещё уведомляет мастера о разрешении или его отзыве и пишет журнал. Повтор того же
 * значения ничего не меняет и второй раз не уведомляет. Согласие на портфолио — только у завершённой выплатой сделки
 * (`CONFLICT` у отменённой и возвращённой) — тогда остаётся только выбор показа. Затем весь выбор — `setDealShowcase`.
 */
export async function saveShowcase(user: CurrentUser, input: ShowcaseInput): Promise<void> {
  if (isEnabled("dealPortfolio")) {
    try {
      await setPortfolioConsent(user, { dealId: input.dealId, consent: input.photos });
    } catch (e) {
      if (!(isAppError(e) && e.code === "CONFLICT")) throw e;
    }
  }
  await setDealShowcase(user, input);
}
