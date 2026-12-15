"use client";

import { inertOthers } from "aria-hidden";
import { motion, useReducedMotionConfig } from "motion/react";
import {
  Component,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { kit } from "@/i18n/ru/app/kit";
import { logger } from "@/platform/logger";
import { Button } from "./ButtonBase";
import { CARD_MAX_WIDTH, EDGE, HOLE_PAD, findTarget, hasBox, overlayOpen, placeCard, type GuideStep } from "./guide-logic";
import { FADE, presence } from "./motion";

export type { GuideStep } from "./guide-logic";

/** Как закрыт сценарий: прошли до конца, пропустили (кнопка или Esc), нажали на подсвеченную цель. */
export type GuideDoneReason = "finished" | "skipped" | "target-pressed";

export type GuideProps = {
  /** Шаги сценария (1–3). Шаг без цели на странице пропускается. */
  steps: GuideStep[];
  /** Сценарий закрыт человеком — вызывающий ставит отметку. */
  onDone: (reason: GuideDoneReason) => void;
  /** Сбой или нет ни одной цели — слой закрыт без отметки. */
  onAbort: () => void;
  /**
   * Ручной запуск (из листа «Как это работает»): пока открыто окно, слой ждёт по кадрам до 1,5 с — лист ещё закрывается
   * анимацией. Не дождался — `onAbort`. Без флага (автопоказ) при открытом окне слой в этот раз не показывается.
   */
  waitForOverlays?: boolean;
};

/** Сколько ручной запуск ждёт закрытия окна над страницей, мс. */
const OVERLAY_WAIT_MS = 1500;

/** Общее для границы ошибок и слоя: снять `inert` и закрыть сценарий ровно один раз. */
type Session = {
  /** Запомнить снятие `inert` текущего шага (прежнее снимается). */
  hold: (undo: () => void) => void;
  /** Снять `inert`; повторный вызов ничего не делает. */
  release: () => void;
  /** `true` — сценарий закрывается впервые; дальше — `false` (колбэки не повторяются). */
  finish: () => boolean;
};

function createSession(): Session {
  let undo: (() => void) | null = null;
  let ended = false;
  return {
    hold(next) {
      undo?.();
      undo = next;
    },
    release() {
      const current = undo;
      undo = null;
      current?.();
    },
    finish() {
      if (ended) return false;
      ended = true;
      return true;
    },
  };
}

/**
 * Подсказка на экране (спека 2026-12-15, §4.2, R8): модальный слой — затемнение с «окном» вокруг цели (`data-guide`)
 * и карточка рядом с ней. Всё, кроме цели и слоя, — `inert` (`inertOthers` из `aria-hidden`): Tab ходит по кнопкам
 * карточки и цели. Нажатие на затемнение ничего не делает; нажатие на цель закрывает сценарий и выполняет её действие.
 *
 * Слой отказоустойчив: граница ошибок вокруг него, колбэки позиционирования и обработчики в `try/catch`, сторож
 * цели на каждом пересчёте. При сбое слой закрывается через `onAbort` и снимает `inert`, ошибка уходит в `logger`.
 *
 * Не экспортируется из `@/kit`: грузится лениво (`_guides/runtime.tsx`), в общем входе попал бы в общий чанк.
 */
export function Guide(props: GuideProps) {
  const [session] = useState(createSession);
  const { onAbort } = props;
  const failed = (error: unknown) => {
    session.release();
    if (!session.finish()) return;
    logger.error("kit.guide: render failed", { error });
    callerSafely(onAbort);
  };
  return (
    <GuideBoundary onError={failed}>
      <GuideLayer {...props} session={session} />
    </GuideBoundary>
  );
}

/**
 * Колбэк вызывающего (`onDone`, `onAbort`): его ошибка не должна пропасть молча и не должна уйти дальше — слой к этому
 * моменту уже закрыт, `inert` снят. Ошибка — в `logger.error`.
 */
function callerSafely(callback: () => void): void {
  try {
    callback();
  } catch (error) {
    logger.error("kit.guide: caller callback failed", { error });
  }
}

/** Граница ошибок слоя: ошибка отрисовки — слой размонтируется (его эффекты снимают `inert`) и закрывается без отметки. */
class GuideBoundary extends Component<{ onError: (error: unknown) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

type Box = { top: number; left: number; width: number; height: number };
type Geometry = {
  /** «Окно» в затемнении: прямоугольник цели плюс 8 px, скругление цели плюс 8 px (концентрично). */
  hole: Box & { radius: number };
  card: { top: number; left: number } | "bottom";
  cardWidth: number;
  viewportWidth: number;
  /** Наибольшая высота карточки: экран без нижнего меню и полей сверху и снизу — верх карточки не уходит за экран. */
  cardMaxHeight: number;
  bottomInset: number;
};
/** `order` — номера шагов, у которых была цель при показе; `index` — текущий шаг. */
type View = { order: number[]; index: number; geometry: Geometry | null };

/**
 * Размер экрана и высота нижнего меню (панель вкладок телефона). Ширина — по корню документа. Меню — по атрибуту
 * `data-tab-bar` оболочки (`_shell/TabBar.tsx`, там же названа эта связь).
 */
function readViewport() {
  const width = document.documentElement.getBoundingClientRect().width;
  const height = window.innerHeight;
  const bar = document.querySelector("[data-tab-bar]")?.getBoundingClientRect();
  const bottomInset = bar && hasBox(bar) ? Math.max(0, height - bar.top) : 0;
  return { width, height, bottomInset };
}

function sameGeometry(a: Geometry | null, b: Geometry): boolean {
  return a !== null && JSON.stringify(a) === JSON.stringify(b);
}

/** Четыре полосы вокруг «окна»: ловят нажатия на затемнение (и ничего не делают), цель остаётся нажимаемой. */
function scrimParts(hole: Box): CSSProperties[] {
  const top = Math.max(0, hole.top);
  const left = Math.max(0, hole.left);
  const bottom = Math.max(0, hole.top + hole.height);
  const right = Math.max(0, hole.left + hole.width);
  const height = Math.max(0, bottom - top);
  return [
    { top: 0, left: 0, right: 0, height: top },
    { top: bottom, left: 0, right: 0, bottom: 0 },
    { top, left: 0, width: left, height },
    { top, left: right, right: 0, height },
  ];
}

function GuideLayer({ steps, onDone, onAbort, waitForOverlays = false, session }: GuideProps & { session: Session }) {
  const reduced = useReducedMotionConfig() ?? false;
  const [view, setView] = useState<View | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const bodyId = useId();

  /** Сбой или нет целей: без отметки, `inert` снят, ошибка (если есть) — в лог. */
  const abort = (error?: unknown) => {
    session.release();
    if (!session.finish()) return;
    if (error !== undefined) logger.error("kit.guide: layer failed", { error });
    setView(null);
    callerSafely(onAbort);
  };

  /**
   * Человек закрыл сценарий: `inert` снят, фокус — туда, где был. При нажатии на цель фокусом распоряжается сама цель
   * (переход, окно); если же фокус упал на `body` (Safari не даёт кнопке фокус по нажатию, а заголовок карточки
   * размонтирован), через кадр он переводится на цель.
   */
  const done = (reason: GuideDoneReason, pressed?: HTMLElement) => {
    session.release();
    if (!session.finish()) return;
    setView(null);
    const back = returnTo.current;
    if (reason !== "target-pressed" && back?.isConnected) back.focus({ preventScroll: true });
    if (pressed) {
      requestAnimationFrame(() => {
        try {
          const active = document.activeElement;
          if ((active === null || active === document.body) && pressed.isConnected) pressed.focus({ preventScroll: true });
        } catch (error) {
          logger.error("kit.guide: focus after press failed", { error });
        }
      });
    }
    callerSafely(() => onDone(reason));
  };

  /**
   * Следующий шаг с живой целью после текущего; нет — `null`. Пропавшие цели выпадают из счёта шагов, текущий шаг
   * остаётся в счёте, если пройден («Дальше»), и выпадает, если пропала его цель (`keepCurrent: false`).
   */
  const advance = (current: View, keepCurrent: boolean): View | null => {
    const position = current.order.indexOf(current.index);
    const rest = current.order.slice(position + 1).filter((i) => findTarget(document, steps[i].target) !== null);
    if (rest.length === 0) return null;
    const passed = current.order.slice(0, keepCurrent ? position + 1 : position);
    return { order: [...passed, ...rest], index: rest[0], geometry: null };
  };

  /** Цель текущего шага пропала: следующий шаг или, если шагов не осталось, закрытие без отметки. */
  const lost = () => {
    const next = view && advance(view, false);
    if (next) setView(next);
    else abort();
  };

  const next = () => {
    try {
      if (!view) return;
      if (view.order.indexOf(view.index) === view.order.length - 1) return done("finished");
      const following = advance(view, true);
      if (following) setView(following);
      else abort();
    } catch (error) {
      abort(error);
    }
  };

  const skip = () => {
    try {
      done("skipped");
    } catch (error) {
      abort(error);
    }
  };

  /** Пересчёт места: сторож цели, затем «окно» и карточка. Карточке сразу задаётся ширина, чтобы измерить высоту. */
  const measure = (target: HTMLElement) => {
    if (!target.isConnected) return lost();
    const rect = target.getBoundingClientRect();
    if (!hasBox(rect)) return lost();
    const viewport = readViewport();
    const cardWidth = Math.max(0, Math.min(CARD_MAX_WIDTH, viewport.width - 2 * EDGE));
    const card = cardRef.current;
    if (card) card.style.width = `${cardWidth}px`;
    const cardHeight = card?.getBoundingClientRect().height ?? 0;
    const radius = Number.parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0;
    const geometry: Geometry = {
      hole: {
        top: rect.top - HOLE_PAD,
        left: rect.left - HOLE_PAD,
        width: rect.width + 2 * HOLE_PAD,
        height: rect.height + 2 * HOLE_PAD,
        radius: radius + HOLE_PAD,
      },
      card: placeCard(rect, { width: cardWidth, height: cardHeight }, viewport),
      cardWidth,
      viewportWidth: viewport.width,
      cardMaxHeight: Math.max(0, viewport.height - viewport.bottomInset - 2 * EDGE),
      bottomInset: viewport.bottomInset,
    };
    setView((current) => (current && !sameGeometry(current.geometry, geometry) ? { ...current, geometry } : current));
  };

  const onStart = useEffectEvent(() => {
    const order = steps.flatMap((step, i) => (findTarget(document, step.target) ? [i] : []));
    if (order.length === 0) return abort();
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setView({ order, index: order[0], geometry: null });
  });
  const onAbortEvent = useEffectEvent((error?: unknown) => abort(error));
  const onDoneEvent = useEffectEvent((reason: GuideDoneReason, pressed?: HTMLElement) => done(reason, pressed));
  const onLost = useEffectEvent(() => lost());
  const onMeasure = useEffectEvent((target: HTMLElement) => measure(target));
  // Шаги читаются через событие эффекта: новый массив шагов при перерисовке вызывающего не перезапускает показ шага
  // (иначе фокус прыгал бы на заголовок, а inert снимался и ставился заново).
  const targetOf = useEffectEvent((index: number) => findTarget(document, steps[index].target));

  // Запуск: окна над страницей нет — сразу; есть — автопоказ откладывается до следующего раза, ручной ждёт по кадрам.
  useEffect(() => {
    try {
      // Решение читает DOM (цели, открытые окна) — только после монтирования, а не при отрисовке.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (!overlayOpen(document)) return onStart();
      if (!waitForOverlays) return;
      const started = performance.now();
      let frame = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Окно ушло из DOM — старт ещё через одну задачу: FocusScope Radix возвращает фокус на кнопку, открывшую окно, в
      // setTimeout(0) после размонтирования. Так слой запоминает эту кнопку, а не `body`, и после «Понятно» вернёт фокус туда.
      const start = () => {
        try {
          onStart();
        } catch (error) {
          onAbortEvent(error);
        }
      };
      const tick = () => {
        try {
          if (!overlayOpen(document)) timer = setTimeout(start, 0);
          else if (performance.now() - started >= OVERLAY_WAIT_MS) onAbortEvent();
          else frame = requestAnimationFrame(tick);
        } catch (error) {
          onAbortEvent(error);
        }
      };
      frame = requestAnimationFrame(tick);
      return () => {
        cancelAnimationFrame(frame);
        clearTimeout(timer);
      };
    } catch (error) {
      onAbortEvent(error);
    }
    // Только при монтировании: сценарий запускается один раз.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stepIndex = view?.index ?? -1;
  // Показ шага: прокрутка к цели, inert, место, фокус на заголовок, подписки на пересчёт. До отрисовки — без мигания.
  useLayoutEffect(() => {
    if (stepIndex < 0) return;
    const cleanups: (() => void)[] = [];
    try {
      const target = targetOf(stepIndex);
      const layer = layerRef.current;
      if (!target || !layer) {
        // Цель пропала между отрисовкой и показом (DOM вне React): следующий шаг или закрытие без отметки.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        onLost();
        return;
      }
      target.scrollIntoView({ block: "center" });
      session.hold(inertOthers([target, layer]));
      onMeasure(target);
      titleRef.current?.focus({ preventScroll: true });

      const recompute = () => {
        try {
          onMeasure(target);
        } catch (error) {
          onAbortEvent(error);
        }
      };
      window.addEventListener("scroll", recompute, { capture: true, passive: true });
      window.addEventListener("resize", recompute);
      cleanups.push(() => {
        window.removeEventListener("scroll", recompute, { capture: true });
        window.removeEventListener("resize", recompute);
      });
      // Размер цели, карточки и корня (смена шрифта меняет раскладку).
      if (typeof ResizeObserver !== "undefined") {
        const observer = new ResizeObserver(recompute);
        observer.observe(target);
        if (cardRef.current) observer.observe(cardRef.current);
        observer.observe(document.documentElement);
        cleanups.push(() => observer.disconnect());
      }
      // Нажатие на цель: сценарий закрыт с отметкой, действие цели выполняется (событие не гасится).
      const pressed = () => {
        try {
          onDoneEvent("target-pressed", target);
        } catch (error) {
          onAbortEvent(error);
        }
      };
      target.addEventListener("click", pressed, { capture: true });
      cleanups.push(() => target.removeEventListener("click", pressed, { capture: true }));
      const key = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        try {
          event.preventDefault();
          onDoneEvent("skipped");
        } catch (error) {
          onAbortEvent(error);
        }
      };
      document.addEventListener("keydown", key);
      cleanups.push(() => document.removeEventListener("keydown", key));
    } catch (error) {
      onAbortEvent(error);
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
      session.release();
    };
  }, [stepIndex, session]);

  if (view === null) return null;
  const step = steps[view.index];
  const position = view.order.indexOf(view.index);
  const last = position === view.order.length - 1;
  const geometry = view.geometry;
  const cardStyle: CSSProperties =
    geometry === null
      ? { left: EDGE, right: EDGE, bottom: EDGE }
      : geometry.card === "bottom"
        ? {
            left: Math.max(0, (geometry.viewportWidth - geometry.cardWidth) / 2),
            bottom: geometry.bottomInset + EDGE,
            width: geometry.cardWidth,
            maxHeight: geometry.cardMaxHeight,
          }
        : { top: geometry.card.top, left: geometry.card.left, width: geometry.cardWidth, maxHeight: geometry.cardMaxHeight };
  // Меньше движения — без анимации вовсе: слой сразу в конечном виде.
  const fade = reduced ? { initial: false as const } : { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: FADE };
  const rise = reduced ? { initial: false as const } : presence(false, { y: 8 });

  return createPortal(
    <div ref={layerRef} data-guide-layer className="pointer-events-none fixed inset-0 z-50">
      {geometry && (
        <>
          <motion.div
            data-guide-hole
            aria-hidden
            className="guide-hole fixed"
            style={{
              top: geometry.hole.top,
              left: geometry.hole.left,
              width: geometry.hole.width,
              height: geometry.hole.height,
              borderRadius: geometry.hole.radius,
            }}
            {...fade}
          />
          {scrimParts(geometry.hole).map((part, i) => (
            <div key={i} data-guide-scrim aria-hidden className="pointer-events-auto fixed" style={part} />
          ))}
        </>
      )}
      <motion.div
        ref={cardRef}
        role="dialog"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-guide-card
        className="pointer-events-auto fixed flex max-h-11/12 flex-col rounded-card bg-raised p-4 text-body text-ink shadow-overlay"
        style={cardStyle}
        {...rise}
      >
        {/* При крупном шрифте прокручивается текст, а ряд кнопок закреплён внизу карточки: «Пропустить» видна всегда. */}
        <div data-guide-scroll className="min-h-0 shrink overflow-y-auto">
          <p className="text-sub text-muted">{kit.guide.step(position + 1, view.order.length)}</p>
          <h2 ref={titleRef} id={titleId} tabIndex={-1} className="mt-1 text-headline text-ink outline-none">
            {step.title}
          </h2>
          <p id={bodyId} className="mt-2 text-body text-ink">
            {step.body}
          </p>
        </div>
        <div data-guide-actions className="mt-4 flex shrink-0 flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={skip}>
            {kit.guide.skip}
          </Button>
          <Button onClick={next}>{last ? kit.guide.done : kit.guide.next}</Button>
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}
