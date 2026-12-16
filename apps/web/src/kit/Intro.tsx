"use client";

import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { kit } from "@/i18n/ru/app/kit";
import type { Device } from "@/platform/device";
import { Button } from "./ButtonBase";
import { cn } from "./cn";
import { Dialog } from "./Dialog";
import { Sheet } from "./Sheet";

/** Карточка знакомства: иконка из набора kit (lucide), заголовок до 6 слов, одно предложение. */
export type IntroCard = { icon: LucideIcon; title: string; body: string };

export type IntroProps = {
  /** Телефон — шторка, компьютер — диалог (как у `ConfirmDialog`). */
  device: Device;
  cards: IntroCard[];
  /** Любое закрытие: «Начать», «Пропустить», Esc, крестик, жест. Вызывается один раз; вызывающий ставит отметку. */
  onClose: () => void;
};

/**
 * Знакомство с сервисом (спека 2026-12-15, §4.1): карточки по одной, «Дальше» и «Пропустить», на последней — «Начать»;
 * точки прогресса и подпись «2 из 4». Фокус — на заголовке карточки при открытии и при смене карточки.
 *
 * Не экспортируется из `@/kit`: грузится лениво (`_guides/runtime.tsx`), в общем входе попал бы в общий чанк.
 */
export function Intro({ device, cards, onClose }: IntroProps) {
  const [open, setOpen] = useState(true);
  const [index, setIndex] = useState(0);
  const closed = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // Новая карточка — фокус на её заголовок: диктор читает её, а не остаётся на нажатой кнопке.
  useEffect(() => {
    if (index > 0) heading.current?.focus({ preventScroll: true });
  }, [index]);

  if (cards.length === 0) return null;
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    setOpen(false);
    onClose();
  };
  const position = Math.min(index, cards.length - 1);
  const card = cards[position];
  const last = position === cards.length - 1;
  const mobile = device === "mobile";
  const Icon = card.icon;
  const focusHeading = (event: Event) => {
    event.preventDefault();
    heading.current?.focus({ preventScroll: true });
  };

  const content = (
    <div className="flex flex-col">
      <span aria-hidden className="flex size-16 items-center justify-center rounded-full bg-accent-soft text-accent">
        <Icon className="size-8" />
      </span>
      <h3 ref={heading} tabIndex={-1} className="mt-4 text-headline text-ink outline-none">
        {card.title}
      </h3>
      <p className="mt-2 text-body text-ink">{card.body}</p>
      <div className="mt-4 flex items-center gap-3">
        <div aria-hidden className="flex gap-2">
          {cards.map((item, i) => (
            <span
              key={`${i}-${item.title}`}
              data-intro-dot
              data-current={i === position ? "" : undefined}
              className={cn("size-2 rounded-full", i <= position ? "bg-accent" : "bg-line-strong")}
            />
          ))}
        </div>
        <p className="text-sub text-muted">{kit.guide.of(position + 1, cards.length)}</p>
      </div>
      <div className={cn("mt-6 flex gap-2", mobile ? "flex-col" : "justify-end")}>
        {/* Телефон: главное действие сверху, в зоне большого пальца; «Пропустить» — под ним. */}
        {!last && !mobile && (
          <Button variant="secondary" onClick={close}>
            {kit.guide.skip}
          </Button>
        )}
        <Button full={mobile} onClick={last ? close : () => setIndex(position + 1)}>
          {last ? kit.guide.start : kit.guide.next}
        </Button>
        {!last && mobile && (
          <Button variant="quiet" full onClick={close}>
            {kit.guide.skip}
          </Button>
        )}
      </div>
    </div>
  );
  const common = {
    title: kit.guide.introLabel,
    open,
    onOpenChange: (next: boolean) => {
      if (!next) close();
    },
    onOpenAutoFocus: focusHeading,
  };
  return mobile ? <Sheet {...common}>{content}</Sheet> : <Dialog {...common}>{content}</Dialog>;
}
