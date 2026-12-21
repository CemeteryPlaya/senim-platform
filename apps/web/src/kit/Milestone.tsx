"use client";

import { Check } from "lucide-react";
import { motion, useReducedMotionConfig } from "motion/react";
import { useRef, useState } from "react";
import { kit } from "@/i18n/ru/app/kit";
import type { Device } from "@/platform/device";
import { Button } from "./ButtonBase";
import { Dialog } from "./Dialog";
import { SPRING } from "./motion";
import { Sheet } from "./Sheet";

/** Появление галочки: пружина без отскока, 0,35 с (спека: не дольше 400 мс). */
export const CHECK_IN = SPRING.default;

export type MilestoneProps = {
  /** Телефон — шторка, компьютер — диалог. */
  device: Device;
  /** Что произошло: «Работа принята». Без сумм и процентов. */
  title: string;
  /** Одна строка «что дальше». */
  next: string;
  /** Любое закрытие: «Понятно», Esc, крестик, жест. Вызывается один раз. */
  onClose: () => void;
};

/**
 * «Готово» (спека 2026-12-15, §4.5): спокойное окно с галочкой, одной строкой «что дальше» и кнопкой «Понятно». Без
 * очков, сумм и процентов (R9). Галочка появляется за 0,35 с; при `prefers-reduced-motion` — сразу, без анимации.
 *
 * Не экспортируется из `@/kit`: грузится лениво (`_guides/runtime.tsx`), в общем входе попал бы в общий чанк.
 */
export function Milestone({ device, title, next, onClose }: MilestoneProps) {
  const reduced = useReducedMotionConfig() ?? false;
  const [open, setOpen] = useState(true);
  const closed = useRef(false);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    setOpen(false);
    onClose();
  };
  const mobile = device === "mobile";
  const appear = reduced
    ? { initial: false as const }
    : { initial: { opacity: 0, scale: 0.6 }, animate: { opacity: 1, scale: 1 }, transition: CHECK_IN };

  const content = (
    <div className="flex flex-col">
      <motion.span
        data-milestone-check
        aria-hidden
        className="flex size-16 items-center justify-center rounded-full bg-accent-soft text-accent"
        {...appear}
      >
        <Check className="size-8" />
      </motion.span>
      <p className="mt-4 text-body text-ink">{next}</p>
      <div className={mobile ? "mt-6 flex flex-col" : "mt-6 flex justify-end"}>
        <Button full={mobile} onClick={close}>
          {kit.guide.done}
        </Button>
      </div>
    </div>
  );
  const common = {
    title,
    open,
    onOpenChange: (value: boolean) => {
      if (!value) close();
    },
  };
  return mobile ? <Sheet {...common}>{content}</Sheet> : <Dialog {...common}>{content}</Dialog>;
}
