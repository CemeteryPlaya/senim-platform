import { z } from "zod";
import { identity as identityTexts } from "@/i18n/ru/identity";
import { clientIdentitySchema } from "@/modules/requests/client";

// ФИО и ИИН покупателя при заключении оферты (спека 2026-12-13, п. 7.2–7.3): «Принять цену», «Предложить свою цену»,
// «Согласиться на оферту» после замера. Что показывать — решает страница по проекции пользователя; схемы действий —
// плоские (`fullName`, `iin` рядом с прочими полями формы), иначе ошибки вложенного объекта не дошли бы до полей.

const t = identityTexts.clientIdentity;

/**
 * Что о личности покупателя знает экран: ФИО (уже записанное identity) и есть ли ИИН. Полного ИИН здесь нет — только факт.
 * Один объект на всю цепочку страница → кнопка → форма.
 */
export type BuyerIdentity = { fullName: string | null; hasIin: boolean };

export function buyerIdentityOf(user: { fullName: string | null; iinLast4: string | null }): BuyerIdentity {
  return { fullName: user.fullName, hasIin: Boolean(user.iinLast4) };
}

/** ФИО и ИИН записаны — форма без полей (подтверждение как раньше). */
export function hasBuyerIdentity(identity: BuyerIdentity): boolean {
  return Boolean(identity.fullName) && identity.hasIin;
}

export type IdentityFieldsShown = { fullName: boolean; iin: boolean };

/**
 * Какие поля на форме: нет записанного — поле; сервер ответил ошибкой у поля (`revealed`: форма без полей, а страница
 * отстала — IDENTITY_REQUIRED при гонке) — тоже поле. ФИО записано, ИИН нет — только поле ИИН (ФИО — текстом над ним).
 * Поле ФИО — всегда вместе с полем ИИН («оба или ни одного»).
 */
export function identityFieldsShown(identity: BuyerIdentity, revealed: IdentityFieldsShown): IdentityFieldsShown {
  const fullName = !identity.fullName || revealed.fullName;
  return { fullName, iin: fullName || !identity.hasIin || revealed.iin };
}

/**
 * Поля формы: необязательные (формы без полей их не шлют); пришли — по правилам модуля (`clientIdentitySchema`): ФИО — без
 * крайних пробелов, 1–120; ИИН — без пробелов, 12 цифр. Пустое поле — «Укажите ФИО» / «Укажите ИИН».
 */
export const identityFields = {
  fullName: clientIdentitySchema.shape.fullName.optional(),
  iin: clientIdentitySchema.shape.iin.optional(),
};

/**
 * «Оба или ни одного» — ошибка у поля, которого не хватает. Исключение: пришёл только ИИН — у покупателя уже записано ФИО
 * (форма показала его текстом), обработчик берёт ФИО из пользователя (`identityInput`).
 */
export function bothOrNeither(value: { fullName?: string | undefined; iin?: string | undefined }, ctx: z.RefinementCtx): void {
  if (value.fullName !== undefined && value.iin === undefined) ctx.addIssue({ code: "custom", message: t.iinRequired, path: ["iin"] });
}
