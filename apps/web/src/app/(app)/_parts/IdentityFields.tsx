"use client";

import { useState } from "react";
import { offer } from "@/i18n/ru/app/offer";
import { identity as identityTexts } from "@/i18n/ru/identity";
import { IinField, Stack, TextField, TextLink } from "@/kit";
import { SUPPORT_HREF } from "../_shell/support";
import { identityFieldsShown, type BuyerIdentity, type IdentityFieldsShown } from "./buyer-identity";

// Поля ФИО и ИИН покупателя в формах заключения оферты (спека 2026-12-13, п. 7.3): «Принять цену», «Предложить свою
// цену», «Согласиться на оферту». Подписи полей и отказы — identityTexts.clientIdentity (общие с анкетой мастера); строка над
// полями — offer.identity (покупателю — «для оферты», без слова «договор»).

const t = identityTexts.clientIdentity;
const buyer = offer.identity;

/**
 * Какие поля показать: по записанному (страница) и по ответу сервера — ошибка у ФИО или ИИН раскрывает поле, и оно
 * остаётся, пока форма на экране (правка поля снимает ошибку, но поле не прячется посреди ввода).
 */
export function useIdentityFields(identity: BuyerIdentity, fieldErrors: Record<string, string>): IdentityFieldsShown & { any: boolean } {
  const [revealed, setRevealed] = useState<IdentityFieldsShown>({ fullName: false, iin: false });
  const next = { fullName: revealed.fullName || fieldErrors["fullName"] !== undefined, iin: revealed.iin || fieldErrors["iin"] !== undefined };
  // Обновление во время отрисовки (а не в эффекте): поле появляется в той же отрисовке, что и его ошибка, — фокус формы
  // к первому полю с ошибкой его находит.
  if (next.fullName !== revealed.fullName || next.iin !== revealed.iin) setRevealed(next);
  const shown = identityFieldsShown(identity, next);
  return { ...shown, any: shown.fullName || shown.iin };
}

/** Ошибка у поля ФИО или ИИН — общая плашка формы не нужна: ошибки только у полей. */
export function identityErrorAtField(fieldErrors: Record<string, string>): boolean {
  return fieldErrors["fullName"] !== undefined || fieldErrors["iin"] !== undefined;
}

/**
 * Первое поле формы (не скрытое и не отключённое) получает фокус — при открытии окна с полями ФИО и ИИН. `true` — фокус
 * поставлен (окно не ставит свой).
 */
export function focusFirstField(form: HTMLFormElement | null): boolean {
  const field = form?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input:not([type=hidden]):not(:disabled), textarea:not(:disabled)");
  if (!field) return false;
  field.focus({ preventScroll: true });
  return true;
}

/**
 * Строка «ФИО и ИИН нужны для оферты…», поле «ФИО полностью» (или записанное ФИО текстом — тогда только поле ИИН) и поле «ИИН».
 * «ИИН уже указан в другом профиле» — под полем ссылка «Написать в поддержку». Полный ИИН уходит только в действие: в
 * адрес и хранилище браузера он не попадает (поле неуправляемое, без черновика).
 */
export function IdentityFields({ identity, shown, errors }: { identity: BuyerIdentity; shown: IdentityFieldsShown; errors: Record<string, string> }) {
  return (
    <Stack>
      <p className="text-body text-muted">{buyer.lead}</p>
      {shown.fullName ? (
        <TextField
          label={t.fullName}
          name="fullName"
          autoComplete="name"
          autoCapitalize="words"
          autoCorrect="off"
          spellCheck={false}
          maxLength={120}
          defaultValue={identity.fullName ?? undefined}
          error={errors["fullName"]}
        />
      ) : (
        identity.fullName && (
          <div className="flex flex-col gap-1">
            <p className="text-sub font-medium text-ink">{t.fullName}</p>
            <p className="text-body text-ink">{identity.fullName}</p>
          </div>
        )
      )}
      {shown.iin && (
        <div className="flex flex-col">
          <IinField label={t.iin} name="iin" error={errors["iin"]} />
          {errors["iin"] === t.iinTaken && <TextLink href={SUPPORT_HREF}>{t.supportLink}</TextLink>}
        </div>
      )}
    </Stack>
  );
}
