"use client";

import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes, Ref } from "react";
import { kit } from "@/i18n/ru/app/kit";
import { lookClasses, primaryMark, type StyleOptions } from "./button-styles";
import { cn } from "./cn";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  StyleOptions & {
    /**
     * Идёт действие: aria-disabled и aria-busy, нажатие (и повторная отправка формы) гасится, фокус не теряется.
     * Явный `disabled` вызывающего остаётся нативным.
     */
    pending?: boolean;
    /** Ссылка на элемент (React 19: обычный проп); нужна, например, чтобы вернуть на кнопку фокус после окна. */
    ref?: Ref<HTMLButtonElement>;
  };

/** Клиентская часть: нужен обработчик клика, гасящий повтор. По умолчанию `type="button"`. */
export function Button({
  variant,
  size,
  full,
  flush,
  pending = false,
  className,
  children,
  type = "button",
  onClick,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(lookClasses({ variant, size, full, pending, flush }), className)}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      data-primary-action={primaryMark(variant)}
      onClick={(event) => {
        if (pending) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onClick?.(event);
      }}
      {...rest}
    >
      {/* Подпись остаётся в потоке и в доступном имени (прозрачная, не скрытая): ширина не меняется. */}
      <span className={cn(pending && "opacity-0")}>{children}</span>
      {pending && (
        <>
          <Loader2 aria-hidden className="absolute size-5 animate-spin" />
          <span className="sr-only">{`, ${kit.pending.toLowerCase()}`}</span>
        </>
      )}
    </button>
  );
}
