"use client";

import { useState, type FocusEvent } from "react";
import { kit } from "@/i18n/ru/app/kit";
import { afterPress } from "./after-press";
import type { FieldProps } from "./fields";
import { checkIdentity, type IdCheck, type IdentityKind } from "./id-check";
import { MaskedField } from "./MaskedField";
import { IIN_MASK } from "./mask-logic";

export type IinFieldProps = FieldProps & {
  /** ИИН человека (по умолчанию) или БИН организации: разные правила проверки и тексты ошибки. */
  kind?: IdentityKind;
  defaultValue?: string;
  autoFocus?: boolean;
  /** После каждой правки: цифры номера без пробелов. */
  onValueChange?: (digits: string) => void;
  /** Уход с поля: вызывается после своей проверки номера. */
  onBlur?: (event: FocusEvent<HTMLInputElement>) => void;
};

const t = kit.fields;

/** Текст ошибки по итогу проверки; `null` — ошибки нет (номер верный или ещё набирается). */
function problemOf(kind: IdentityKind, check: IdCheck): string | null {
  if (check === "short") return kind === "iin" ? t.iinShort : t.binShort;
  if (check === "invalid") return kind === "iin" ? t.iinInvalid : t.binInvalid;
  return null;
}

/**
 * Поле ИИН или БИН: только цифры, не больше 12, показ группами «870304 300 612». Номер проверяется до отправки — сразу
 * после 12-й цифры и при уходе с поля (те же правила, что у схем identity: контрольная цифра, дата, тип); ошибка у поля.
 * Ушли с поля нажатием (кнопка, ссылка) — ошибка появляется после отпускания (`afterPress`): не сдвигает кнопку из-под щелчка.
 * Пока человек правит номер, прежняя ошибка снимается. Ошибка с сервера (`error`) важнее своей. В форму уходят цифры без
 * пробелов. После сохранения номер не показывается (только 4 последние цифры — дело экрана). Клиентский компонент.
 */
export function IinField({ kind = "iin", error, onBlur, onValueChange, ...field }: IinFieldProps) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <MaskedField
      {...field}
      mask={IIN_MASK}
      error={error ?? problem ?? undefined}
      onValueChange={(digits) => {
        setProblem(problemOf(kind, checkIdentity(kind, digits, false)));
        onValueChange?.(digits);
      }}
      onBlur={(e) => {
        const digits = IIN_MASK.keep(e.currentTarget.value);
        afterPress(() => setProblem(problemOf(kind, checkIdentity(kind, digits, true))));
        onBlur?.(e);
      }}
      inputMode="numeric"
      autoComplete="off"
      className="tabular-nums"
    />
  );
}
