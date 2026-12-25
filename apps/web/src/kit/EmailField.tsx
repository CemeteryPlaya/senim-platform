"use client";

import { useRef, useState } from "react";
import { kit } from "@/i18n/ru/app/kit";
import { InputField, type FieldProps, type LabelHiddenProp } from "./fields";
import { suggestEmail } from "./field-logic";
import { FixHint, useFixHint } from "./fix-hint";
import { useMountFocus } from "./useMountFocus";

export type EmailFieldProps = FieldProps & LabelHiddenProp & {
  defaultValue?: string;
  autoFocus?: boolean;
  maxLength?: number;
};

/**
 * Поле почты: клавиатура с «@», автозаполнение `email`, без автоисправления и заглавной буквы. Если домен похож на
 * частый, но с опечаткой («gmial.com», «mail.ri», «yandex.ry»), под полем — «Возможно, вы имели в виду …?»: нажатие
 * подставляет исправленный адрес и возвращает фокус в поле. Когда подсказка появляется и как останавливает первую отправку —
 * `useFixHint`; по паузе в наборе — только когда в домене уже есть точка. В форму уходит то, что в поле (разбор — схема
 * действия). Клиентский компонент.
 */
export function EmailField({ defaultValue = "", autoFocus, maxLength = 254, ...field }: EmailFieldProps) {
  const [value, setValue] = useState(defaultValue);
  const input = useRef<HTMLInputElement>(null);
  useMountFocus(input, autoFocus);
  const fix = useFixHint({ input, value, suggest: suggestEmail, ready: (value.split("@")[1] ?? "").includes(".") });

  function accept(email: string) {
    const el = input.current;
    setValue(email);
    el?.focus();
    // Правка мимо набора: форма узнаёт о ней из события input (снять ошибку поля).
    el?.dispatchEvent(new Event("input", { bubbles: true }));
  }

  return (
    <InputField
      {...field}
      ref={input}
      type="email"
      inputMode="email"
      autoComplete="email"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      maxLength={maxLength}
      value={value}
      onChange={(e) => setValue(e.currentTarget.value)}
      after={<FixHint text={fix && kit.fields.emailSuggest(fix)} onAccept={() => fix && accept(fix)} />}
    />
  );
}
