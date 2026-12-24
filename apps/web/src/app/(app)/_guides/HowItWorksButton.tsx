"use client";

import { CircleHelp } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from "react";
import { guides as text } from "@/i18n/ru/app/guides";
import { Button, ListRow } from "@/kit";
import { logger } from "@/platform/logger";
import { useGuides } from "./GuideContext";
import { GuideSafe } from "./GuideSafe";
import type { HowItWorksSheetProps } from "./HowItWorksSheet";

/**
 * Где стоит кнопка (спека 2026-12-15, §4.4):
 * - `title` — телефон, строка заголовка корневого экрана вкладки рядом с колокольчиком (оболочка, `TitleBell`);
 * - `nav` — компьютер, шапка справа (оболочка): размер и значок — как у соседнего действия (`ShellAction`). Крупнее шапка
 *   покупателя не помещалась в строку и вырастала вдвое;
 * - `compact` — телефон, вложенный экран со сценарием: справа в шапке экрана (`PageTitle trailing`, `WizardHeader
 *   action`, шапка чата). Только иконка. Кладёт сам экран; на компьютере не рисуется — там кнопка уже в шапке;
 * - `row` — пункт `HelpBlock` с подписью «Подсказки и знакомство с сервисом» (другое имя, чтобы на странице не было двух
 *   одинаковых), без цели подсказки: цель `how-it-works` на странице одна.
 */
export type HowItWorksVariant = "title" | "nav" | "row" | "compact";

/**
 * Не помещается подпись в строке заголовка (крупный шрифт): подпись перенеслась на вторую строку или кнопка ушла под
 * первую строку заголовка. Тогда остаётся иконка, имя для диктора — то же. Экспорт — для теста.
 */
export function labelOverflows(m: { labelHeight: number; labelLine: number; buttonTop: number; title: { top: number; line: number } | null }): boolean {
  const wrapped = Number.isFinite(m.labelLine) && m.labelLine > 0 && m.labelHeight > m.labelLine * 1.5;
  const below = m.title !== null && Number.isFinite(m.title.line) && m.buttonTop >= m.title.top + m.title.line;
  return wrapped || below;
}

const lineOf = (el: Element) => Number.parseFloat(getComputedStyle(el).lineHeight);

/**
 * Строка заголовка телефона: подпись видна, пока помещается. Замер — с подписью (на время замера признак снимается и
 * тут же возвращается, без отрисовки между), поэтому состояние не мигает. Пересчёт — при смене размера кнопки и корня
 * документа (смена шрифта).
 */
function useIconOnly(enabled: boolean, button: RefObject<HTMLButtonElement | null>): boolean {
  const [iconOnly, setIconOnly] = useState(false);
  useLayoutEffect(() => {
    const node = button.current;
    if (!enabled || !node || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const label = node.querySelector<HTMLElement>("[data-how-label]");
      if (!label) return;
      const had = node.hasAttribute("data-icon-only");
      if (had) node.removeAttribute("data-icon-only");
      const h1 = node.closest("header")?.querySelector("h1");
      const overflowing = labelOverflows({
        labelHeight: label.offsetHeight,
        labelLine: lineOf(label),
        buttonTop: node.getBoundingClientRect().top,
        title: h1 ? { top: h1.getBoundingClientRect().top, line: lineOf(h1) } : null,
      });
      if (had) node.setAttribute("data-icon-only", "");
      setIconOnly(overflowing);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, [enabled, button]);
  return iconOnly;
}

/**
 * Кнопка «Как это работает» с иконкой «?» (спека 2026-12-15, §4.4): открывает лист — его код грузится при первом
 * нажатии (`import()`), а не со страницей. Только у покупателя и мастера: без контекста подсказок (гость, сотрудник,
 * шаги анкеты) кнопки нет. Высота — 48 px.
 */
export function HowItWorksButton({ variant }: { variant: HowItWorksVariant }) {
  const guides = useGuides();
  const ref = useRef<HTMLButtonElement>(null);
  const [Sheet, setSheet] = useState<ComponentType<HowItWorksSheetProps> | null>(null);
  const [open, setOpen] = useState(false);
  const iconOnly = useIconOnly(variant === "title" && guides !== null, ref);

  if (!guides) return null;
  if (variant === "compact" && guides.device !== "mobile") return null;

  const openSheet = () => {
    if (Sheet) return setOpen(true);
    import("./HowItWorksSheet").then(
      ({ HowItWorksSheet }) => {
        setSheet(() => HowItWorksSheet);
        setOpen(true);
      },
      (error: unknown) => logger.warn("guides.sheet.load_failed", { error }),
    );
  };
  // Сбой отрисовки листа — листа нет, экран на месте (R8); следующее нажатие пробует снова.
  const sheet = Sheet && (
    <GuideSafe where="sheet" resetKey={open} onError={() => setOpen(false)}>
      <Sheet open={open} onOpenChange={setOpen} returnFocusTo={ref} />
    </GuideSafe>
  );

  if (variant === "row") {
    return (
      <>
        <ListRow label={text.helpItem} onSelect={openSheet} opensDialog />
        {sheet}
      </>
    );
  }

  const icon = variant === "nav" ? <CircleHelp aria-hidden className="size-4 shrink-0" strokeWidth={2} /> : <CircleHelp aria-hidden className="size-6 shrink-0" strokeWidth={1.75} />;
  if (variant === "compact") {
    return (
      <>
        <Button ref={ref} variant="quiet" size="sm" aria-label={text.button} aria-haspopup="dialog" data-guide="how-it-works" onClick={openSheet}>
          {icon}
        </Button>
        {sheet}
      </>
    );
  }
  return (
    <>
      {/* Подпись в потоке всегда (по ней замер); при крупном шрифте в строке заголовка — только для диктора. */}
      <Button
        ref={ref}
        variant="quiet"
        size="sm"
        aria-label={iconOnly ? text.button : undefined}
        aria-haspopup="dialog"
        data-guide="how-it-works"
        data-icon-only={iconOnly ? "" : undefined}
        className="group/how"
        onClick={openSheet}
      >
        <span className="flex items-center gap-2">
          {icon}
          <span data-how-label className="group-data-icon-only/how:sr-only">
            {text.button}
          </span>
        </span>
      </Button>
      {sheet}
    </>
  );
}
