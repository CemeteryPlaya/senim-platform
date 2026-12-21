import { z } from "zod";
import { masterOffer } from "@/i18n/ru/app/master-offer";
import { masterPreContract } from "@/i18n/ru/app/master-pre-contract";
import { INVITATION_REASON } from "@/modules/requests/client";

const t = masterOffer.errors;

/** Потолок цены в тенге — как у `money` в схеме модуля requests (sendOfferSchema, proposePriceSchema); совпадение держит schema.test.ts. */
export const MAX_PRICE_KZT = 100_000_000;
/** Срок и гарантия — границы схемы модуля (`sendOfferSchema`). */
export const DAYS = { min: 1, max: 365 } as const;
export const WARRANTY = { min: 0, max: 120 } as const;
export const COMMENT_MAX = 1000;

const id = z.string().min(1).max(64);

/** Пробелы между разрядами («1 200 000»): `\s` в JS покрывает и неразрывный, и узкий неразрывный пробел. */
const GROUP_SEPARATORS = /\s/g;

/**
 * Целое число из поля формы в границах `[min, max]`. Разделители разрядов убираются; остаться должны только цифры (никаких
 * запятых, точек и минусов — «12,5» не превращается молча в 125). Текст ошибки — у поля.
 */
const wholeNumber = (min: number, max: number, message: string, maxMessage = message) =>
  z
    .string()
    .max(32, message)
    .transform((raw) => raw.replace(GROUP_SEPARATORS, ""))
    .pipe(z.string().regex(/^\d+$/, message))
    .transform(Number)
    .pipe(z.number().min(min, message).max(max, maxMessage).int(message));

/** Цена в целых тенге (тиыны считает модуль). */
export const priceKzt = wholeNumber(1, MAX_PRICE_KZT, t.price, t.priceMax);

/**
 * Цена из поля, как её понимает форма до отправки (живой расчёт «Вы получите»): та же схема, что на сервере; не цена —
 * `null`. Чистая функция без текстов.
 */
export function parsePriceKzt(raw: string): number | null {
  const parsed = priceKzt.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Условия замера в предложении (сценарии до оферты, флаг preContractFlows) — те же значения, что у модуля. */
export const MEASUREMENT_TERMS = ["FREE", "INCLUDED", "FEE_IF_NO_DEAL"] as const;

const fee = masterPreContract.offer.feeRequired;

/**
 * «Отправить предложение»: цена, срок, гарантия, комментарий. На пути ТЗ условий замера нет; в сценарии до оферты форма
 * добавляет условия замера (`terms`) и плату за выезд (`fee`, нужна при «плата, если сделка не состоится»). Без условий —
 * модуль берёт их из профиля мастера.
 */
export const sendSchema = z
  .strictObject({
    requestId: id,
    price: priceKzt,
    days: wholeNumber(DAYS.min, DAYS.max, t.days),
    warranty: wholeNumber(WARRANTY.min, WARRANTY.max, t.warranty),
    comment: z.string().trim().max(COMMENT_MAX, t.comment).default(""),
    terms: z.enum(MEASUREMENT_TERMS).optional(),
    fee: z
      .string()
      .optional()
      .transform((raw) => (raw === undefined || raw.trim() === "" ? undefined : raw))
      .pipe(wholeNumber(1, MAX_PRICE_KZT, fee).optional()),
  })
  .refine((o) => o.terms !== "FEE_IF_NO_DEAL" || o.fee !== undefined, { message: fee, path: ["fee"] });

/** «Предложить свою цену»: предложение и сумма в тенге. */
export const proposeSchema = z.strictObject({ offerId: id, amount: priceKzt });

/** «Принять»: именно то предложение цены покупателя, что было на экране, и предложение мастера — для проверки и повтора. */
export const acceptSchema = z.strictObject({ offerId: id, proposalId: id });

/** «Отозвать мою цену»: своё открытое предложение цены и предложение мастера — для проверки повтора. */
export const withdrawPriceSchema = z.strictObject({ offerId: id, proposalId: id });

/** «Отказаться от заявки»: своё предложение целиком. */
export const withdrawOfferSchema = z.strictObject({ offerId: id });

/** «Отказаться от приглашения»: заявка и причина (3..300 знаков после обрезки пробелов; текст ошибки — у поля). */
export const declineSchema = z.strictObject({
  requestId: id,
  reason: z.string().trim().min(INVITATION_REASON.min, t.declineReason).max(INVITATION_REASON.max, t.declineReason),
});
