"use client";

import { useEffect, useEffectEvent, useState, type RefObject } from "react";

/** Пауза в наборе, после которой подсказывается исправление. */
export const FIX_PAUSE_MS = 600;

type FixHintOptions = {
  input: RefObject<HTMLInputElement | null>;
  value: string;
  /** Исправленное значение или `null` — исправлять нечего. */
  suggest: (value: string) => string | null;
  /** Можно ли подсказать по паузе: значение дописано до места, где видна опечатка, и подсказку ничто не закрывает. */
  ready: boolean;
  /** Отправка остановлена ради подсказки. */
  onAsk?: () => void;
};

/**
 * Возможная опечатка в поле — не ошибка, а вопрос «Возможно, вы имели в виду…?» (почта, город). Возвращает исправление для
 * нынешнего значения или `null`. Подсказка появляется после паузы в наборе и при попытке отправить форму: значение с
 * опечаткой молча не уходит — первая отправка, если подсказку человек ещё не видел, останавливается и показывает её;
 * повторная без выбора отправляет как есть. При уходе с поля подсказка не появляется сразу: уход — обычно нажатие кнопки,
 * и подсказка, «увиденная» в том же касании, пропустила бы отправку с опечаткой.
 */
export function useFixHint({ input, value, suggest, ready, onAsk }: FixHintOptions): string | null {
  // Подсказка живёт, пока значение то же: правка прячет её сама.
  const [asked, setAsked] = useState<{ value: string; fix: string } | null>(null);
  const ask = useEffectEvent((typed: string): boolean => {
    const fix = suggest(typed);
    if (fix !== null) setAsked({ value: typed, fix });
    return fix !== null;
  });
  const stop = useEffectEvent((event: Event) => {
    const typed = input.current?.value ?? "";
    if (asked?.value === typed || !ask(typed)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    onAsk?.();
    input.current?.scrollIntoView({ block: "center" });
  });

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => ask(value), FIX_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [value, ready]);

  // Свой обработчик на форме срабатывает раньше обработчика React у корня: остановленное событие до `useActionForm` не доходит.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const onSubmit = (event: Event) => stop(event);
    form.addEventListener("submit", onSubmit);
    return () => form.removeEventListener("submit", onSubmit);
  }, [input]);

  return asked?.value === value ? asked.fix : null;
}

/**
 * Строка подсказки под полем. Живая область есть всегда и занимает место заранее: диктор объявит подсказку, а её появление
 * не сдвинет кнопку под пальцем или курсором. `text` — `null`, пока подсказывать нечего.
 */
export function FixHint({ text, onAccept }: { text: string | null; onAccept: () => void }) {
  return (
    <div aria-live="polite" className="min-h-hint text-body">
      {text !== null && (
        <button
          type="button"
          onClick={onAccept}
          className="flex min-h-control w-fit items-center text-left text-body text-ink underline underline-offset-4 wrap-anywhere"
        >
          {text}
        </button>
      )}
    </div>
  );
}
