"use server";

import { ru } from "@/i18n/ru";
import { isPersonError, requireUser, type CurrentUser } from "@/modules/identity";
import { acceptPrice, cancelRequestSchema, chooseOffer, getClientRequest, getNegotiation, offerRefSchema, proposePrice, withdrawPrice } from "@/modules/requests";
import { action } from "@/platform/action";
import { AppError, isAppError, type ErrorCode } from "@/platform/errors";
import { forBuyer, identityInput } from "../../../../_parts/identity-input";
import { preFailure } from "../../_parts/pre-failure";
import { acceptSchema, proposeSchema, withdrawSchema } from "./_parts/schema";

// Торг по предложению мастера (ТЗ п. 9, решение 2.2.3) — обёртки над модулем requests. Вход — zod-схема (_parts/schema.ts),
// первая строка обработчика — роль покупателя; что это сторона именно этого отклика, проверяет модуль (иначе NOT_FOUND).
// Отказы модуля — коды; текст для покупателя — из ru.app.offer.errors (в модуле тексты v1 со словом «отклик»).
// Входы «сессия истекла» и «нужно согласие» (requireUser) проходят как есть: их разбирает outcomeOf на экране.

const t = ru.app.offer.errors;

/** Отказ модуля → тот же код с текстом экрана; `field` — ошибка у поля формы. Чужие коды и не-AppError — как есть. */
function retext(e: unknown, texts: Partial<Record<ErrorCode, string>>, field?: { name: string; codes: readonly ErrorCode[] }): unknown {
  if (!isAppError(e)) return e;
  const text = texts[e.code];
  if (text === undefined) return e;
  const details = field?.codes.includes(e.code) ? { fieldErrors: { [field.name]: [text] } } : undefined;
  return new AppError(e.code, text, details);
}

/** Отказ модуля по сумме — по признаку, а не по тексту; цену мастера называет текст самого модуля. */
function amountRefusal(e: unknown): string {
  if (!isAppError(e)) return t.proposeFailed;
  if (e.details?.reason === "sameAmount") return t.sameAmount;
  return e.details?.reason === "aboveMasterPrice" ? e.message : t.proposeFailed;
}

/**
 * «Предложить свою цену» (и встречная на цену мастера). Своё открытое предложение сначала отзывают (FORBIDDEN), та же
 * цена, что у мастера, и цена выше неё — отказ у поля (VALIDATION), торг закрыт или гонка двух встречных — CONFLICT.
 * Покупатель без ФИО и ИИН присылает их здесь же (мастер может принять его цену — и сделка создастся); ошибки личности
 * (IDENTITY_REQUIRED, отказы identity) — у полей ФИО и ИИН, не у суммы.
 */
export const proposePriceAction = action("app.offer.proposePrice", proposeSchema, async ({ offerId, amount, fullName, iin }) => {
  const user = await requireUser("CLIENT");
  try {
    return await proposePrice(user, { offerId, amountKzt: amount, identity: identityInput(user, { fullName, iin }) });
  } catch (e) {
    if (isPersonError(e)) throw forBuyer(e);
    throw retext(e, { VALIDATION: amountRefusal(e), FORBIDDEN: t.waitAnswer, CONFLICT: t.changed, NOT_FOUND: t.notFound }, { name: "amount", codes: ["VALIDATION"] });
  }
});

/** Сделка, если именно это предложение цены уже принято (повтор, двойное нажатие, вторая вкладка). */
async function acceptedDeal(user: CurrentUser, offerId: string, proposalId: string): Promise<{ dealId: string } | null> {
  const view = await getNegotiation(user, { offerId });
  const round = view.rounds.find((r) => r.id === proposalId);
  if (!round) throw new AppError("NOT_FOUND", t.notFound);
  return round.status === "ACCEPTED" && view.dealId ? { dealId: view.dealId } : null;
}

/**
 * «Принять цену»: принимается ровно то предложение, что было на экране (`proposalId` — сумма предложения неизменна).
 * Мастер успел заменить или отозвать его — модуль отвечает CONFLICT, сделки по устаревшей цене нет. Повтор и двойное
 * нажатие: модуль создаёт одну сделку (условные обновления), а этот обработчик отвечает на повтор той же сделкой —
 * сначала до вызова модуля (уже принято), затем после CONFLICT гонки (параллельный вызов успел первым).
 * Предложение должно принадлежать отклику `offerId` (иначе NOT_FOUND). Покупатель без ФИО и ИИН присылает их здесь же:
 * без них сделка не создаётся; ошибки личности — у полей ФИО и ИИН, а не «экран устарел».
 */
export const acceptPriceAction = action("app.offer.acceptPrice", acceptSchema, async ({ offerId, proposalId, fullName, iin }) => {
  const user = await requireUser("CLIENT");
  try {
    const earlier = await acceptedDeal(user, offerId, proposalId);
    if (earlier) return earlier;
    return await acceptPrice(user, { proposalId, identity: identityInput(user, { fullName, iin }) });
  } catch (e) {
    if (isPersonError(e)) throw forBuyer(e);
    if (isAppError(e) && e.code === "CONFLICT") {
      const raced = await acceptedDeal(user, offerId, proposalId).catch(() => null);
      if (raced) return raced;
    }
    // FORBIDDEN — своё предложение: на экране такой кнопки нет, значит экран устарел.
    throw retext(e, { CONFLICT: t.changed, FORBIDDEN: t.changed, NOT_FOUND: t.notFound });
  }
});

/** «Отозвать мою цену»: только своё открытое (чужое — FORBIDDEN), уже решённое — CONFLICT. */
export const withdrawPriceAction = action("app.offer.withdrawPrice", withdrawSchema, async ({ proposalId }) => {
  const user = await requireUser("CLIENT");
  try {
    await withdrawPrice(user, { proposalId });
  } catch (e) {
    throw retext(e, { FORBIDDEN: t.notYours, CONFLICT: t.changed, NOT_FOUND: t.notFound });
  }
});

const chooseSchema = offerRefSchema.extend({ requestId: cancelRequestSchema.shape.requestId });

/**
 * «Выбрать и перейти к замеру» (сценарий до оферты, флаг preContractFlows; та же схема и функция модуля, что у v1): заявка →
 * «мастер выбран», остальные предложения отклоняются. Повтор, когда это предложение уже выбрано (двойное нажатие, вторая
 * вкладка), — тот же ответ `ok` (`requestId` — чтобы это проверить);
 * выбран другой или заявка уже не открыта — отказ текстом покупателя, второго эффекта нет.
 */
export const chooseOfferAction = action("app.offer.choose", chooseSchema, async ({ requestId, offerId }) => {
  const user = await requireUser("CLIENT");
  try {
    await chooseOffer(user, { offerId });
  } catch (e) {
    if (isAppError(e) && e.code === "CONFLICT") {
      const r = await getClientRequest(user, requestId).catch(() => null);
      if (r?.chosen?.id === offerId) return;
    }
    throw preFailure(e);
  }
});
