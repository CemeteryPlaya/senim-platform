import { z } from "zod";
import { DisputeOutcome, DisputeReason } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { MAX_PRICE_TIYN } from "@/modules/payments";
import { SHOWCASE_ADDRESS_CHOICES } from "./ports";

/**
 * Входы deal-core. Те же схемы использует action() на экранах; сервис тоже разбирает вход,
 * потому что его вызывают и другие модули (requests, operator, documents).
 */

const v = ru.deal.validation;
export const id = z.string().trim().min(1, v.badRef).max(64, v.badRef);
const text = (min: number, max: number, tooShort: string) => z.string().trim().min(min, tooShort).max(max, v.tooLong(max));
/** Фото в одном запросе. Для спора это и предел стороны на весь спор (dispute.ts, `newPhotos`). */
export const MAX_PHOTOS = 12;
const photos = (min: number, tooFew: string) => z.array(id).min(min, tooFew).max(MAX_PHOTOS, v.tooManyPhotos(MAX_PHOTOS));
/** Тиыны: bigint или строка цифр (формы и JSON не передают bigint). */
export const tiyn = z.union([z.bigint(), z.string().regex(/^\d{1,15}$/).transform(BigInt)]);

export const dealRefSchema = z.object({ dealId: id });

export const createDealSchema = z.object({
  requestId: id,
  offerId: id,
  /** Цена X по итогу торга (принятое PriceProposal или цена отклика), тиыны. */
  priceTiyn: tiyn.refine((x) => x > 0n && x <= MAX_PRICE_TIYN, v.price),
  title: text(1, 200, v.title),
});

/** Сдача: фото результата обязательно; координаты — пара или ничего (браузер мог не дать геолокацию). */
export const submitReadySchema = z
  .object({
    dealId: id,
    photoIds: photos(1, v.deliveryPhotos),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    // Браузер может вернуть грубую точность (километры): не отказываем в сдаче, а ограничиваем 100 км.
    accuracyM: z.number().int().min(0).transform((m) => Math.min(m, 100_000)).optional(),
  })
  .refine((x) => (x.lat === undefined) === (x.lng === undefined), { message: v.coordsPair, path: ["lat"] });

/** Отчёт — текст или хотя бы одно фото: в цеху проще снять, чем печатать. Начал писать — не короче двух знаков. */
export const progressReportSchema = z
  .object({
    dealId: id,
    title: z.string().trim().max(120, v.tooLong(120)).default(""),
    text: text(0, 2000, v.progressText)
      .refine((s) => s === "" || s.length >= 2, v.progressText)
      .default(""),
    photoIds: photos(0, v.deliveryPhotos).default([]),
    /** Ключ повтора (форма v2): повтор с тем же ключом отдаёт тот же отчёт. */
    clientKey: z.uuid().optional(),
  })
  .refine((x) => x.text !== "" || x.photoIds.length > 0, { message: v.progressEmpty, path: ["text"] });

export const cancelDealSchema = z.object({ dealId: id, reason: z.string().trim().max(500, v.tooLong(500)).default("") });

export const openDisputeSchema = z.object({
  dealId: id,
  reason: z.enum(DisputeReason),
  description: text(10, 2000, v.disputeDescription),
  photoIds: photos(0, v.deliveryPhotos).default([]),
  /** Ключ повтора (форма v2): повтор с тем же ключом отдаёт тот же отчёт. */
  clientKey: z.uuid().optional(),
});

export const disputePositionSchema = z.object({
  disputeId: id,
  position: text(10, 2000, v.disputePosition),
  photoIds: photos(0, v.deliveryPhotos).default([]),
});

/** Решение спора (ADR-009 раздел 3): доля мастера Y — только при частичном разделе, 0 < Y ≤ X. */
export const resolveDisputeSchema = z
  .object({
    disputeId: id,
    outcome: z.enum(DisputeOutcome),
    masterShareTiyn: tiyn.optional(),
    rationale: text(10, 2000, v.rationale),
  })
  .refine((x) => (x.outcome === "PARTIAL_SPLIT") === (x.masterShareTiyn !== undefined), { message: v.shareOnlyPartial, path: ["masterShareTiyn"] });

export const reviewSchema = z.object({
  dealId: id,
  rating: z.number().int().min(1, v.rating).max(5, v.rating),
  text: z.string().trim().max(2000, v.tooLong(2000)).default(""),
  portfolioConsent: z.boolean().default(false),
});

/**
 * Выбор покупателя оконченной сделки: что видно в профиле мастера (спека 2026-11-17, 3.5). Строгая схема: лишнее поле —
 * отказ. Место — только «не показывать» или «город» (ADR-016): прежние «город и район» и «город, район и ЖК» выбрать
 * больше нельзя (VALIDATION у поля `address`). `clientKey` — ключ повтора формы; повтор с тем же
 * содержимым ничего не меняет и журнал не пишет.
 */
export const showcaseSchema = z.strictObject({
  dealId: id,
  photos: z.boolean(),
  price: z.boolean(),
  address: z.enum(SHOWCASE_ADDRESS_CHOICES, { error: ru.deal.validation.showcaseAddress }),
  signature: z.enum(["NAME", "INITIAL"]),
  clientKey: z.uuid().optional(),
});
export type ShowcaseInput = z.input<typeof showcaseSchema>;
