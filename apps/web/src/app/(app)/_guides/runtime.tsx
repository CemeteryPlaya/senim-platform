"use client";

import { BadgeCheck, FileText, HandCoins, MessageSquare, ShieldCheck, Tag, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { buyerGuides } from "@/i18n/ru/app/buyer-guides";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import { overlayOpen } from "@/kit";
import { Guide } from "@/kit/Guide";
import { Intro, type IntroCard } from "@/kit/Intro";
import { Milestone } from "@/kit/Milestone";
import type { Device } from "@/platform/device";
import { fireMark } from "./fire";
import { markOf, type GuideRole, type GuideShow } from "./queue";
import { scenarioOf } from "./scenarios";

/**
 * Показ подсказок (спека 2026-12-15, §4.1–§4.5, R8): знакомство (`Intro`), «Готово» (`Milestone`) и сценарий экрана
 * (`Guide`). Модуль тяжёлый — слой kit, сценарии и тексты ролей, — поэтому грузится только `import()`: из `GuideMount`
 * экрана (когда очередь решила, что показать) и из листа «Как это работает» (ручной запуск). Статически его не
 * импортирует никто (сторож 18 в `kit/guards.test.ts`, маркеры `check-chunks`).
 *
 * Отметки — только фоном через `fireMark`: любое закрытие знакомства и «Готово», «Понятно», «Пропустить» и нажатие на
 * цель у сценария. Сбой или нет целей (`onAbort`) — без отметки. Перезагрузки и `router.refresh()` нет.
 */

/** Иконки карточек знакомства по порядку текстов роли. */
const INTRO_ICONS: Record<GuideRole, readonly LucideIcon[]> = {
  CLIENT: [FileText, MessageSquare, ShieldCheck, HandCoins],
  EXECUTOR: [BadgeCheck, Tag, ShieldCheck, HandCoins],
};

/** Карточки знакомства роли: тексты зоны роли и иконки kit. */
export function introCards(role: GuideRole): IntroCard[] {
  const texts = role === "CLIENT" ? buyerGuides.intro : masterGuides.intro;
  return texts.map((text, i) => ({ icon: INTRO_ICONS[role][i] ?? ShieldCheck, title: text.title, body: text.body }));
}

/** Сколько ручной запуск ждёт, пока закроется лист «Как это работает» (то же, что у `Guide`), мс. */
const OVERLAY_WAIT_MS = 1500;

type Gate = "waiting" | "ready" | "skipped";

/**
 * Окно над страницей. Автопоказ при открытом окне в этот раз пропускается. Ручной запуск ждёт по кадрам до 1,5 с, пока
 * лист «Как это работает» уйдёт из DOM, — двух шторок сразу не бывает; затем ещё одна задача: окно возвращает фокус на
 * кнопку в setTimeout(0), и знакомство запоминает именно её.
 */
function useOverlayGate(wait: boolean): Gate {
  const [gate, setGate] = useState<Gate>("waiting");
  useEffect(() => {
    const started = performance.now();
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      if (!overlayOpen(document)) timer = setTimeout(() => setGate("ready"), 0);
      else if (!wait || performance.now() - started >= OVERLAY_WAIT_MS) setGate("skipped");
      else frame = requestAnimationFrame(tick);
    };
    if (!overlayOpen(document)) {
      // Окна нет — сразу (решение читает DOM, поэтому после монтирования).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setGate("ready");
    } else if (!wait) {
      setGate("skipped");
    } else {
      frame = requestAnimationFrame(tick);
    }
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
    // Только при монтировании: окно показывается один раз.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return gate;
}

export type GuideRuntimeProps = {
  device: Device;
  /** Роль человека: знакомство своей роли; сценарий другой роли (роль сменили в другой вкладке) не показывается. */
  role: GuideRole;
  /** Что показать — решила очередь (`pickShow`) или лист «Как это работает» (`manual`). */
  show: GuideShow;
};

/** Одно окно подсказок. Новый показ — новый `key` у вызывающего: компонент показывает своё окно один раз. */
export function GuideRuntime({ device, role, show }: GuideRuntimeProps) {
  const manual = show.kind !== "milestone" && show.manual;
  const gate = useOverlayGate(manual);
  const key = markOf(show);

  if (show.kind === "scenario") {
    const scenario = scenarioOf(show.scenario, role);
    if (!scenario) return null;
    // Окна над страницей `Guide` проверяет сам: автопоказ не встаёт поверх окна, ручной ждёт, пока лист уйдёт.
    return <Guide steps={scenario.steps} waitForOverlays={show.manual} onDone={() => fireMark(key)} onAbort={() => undefined} />;
  }
  if (gate !== "ready") return null;
  if (show.kind === "intro") return <Intro device={device} cards={introCards(show.role)} onClose={() => fireMark(key)} />;
  return <Milestone device={device} title={show.milestone.title} next={show.milestone.next} onClose={() => fireMark(key)} />;
}

