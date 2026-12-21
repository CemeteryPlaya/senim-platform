/**
 * Чистые функции слоя подсказок `Guide` (спека 2026-12-15, §4.2, R8): где встать карточке, какие шаги живы, открыто ли
 * окно над страницей. Без React — проверяются unit-тестом.
 */

/** Шаг подсказки: `target` — значение атрибута `data-guide` цели, `title` и `body` — тексты карточки. */
export type GuideStep = { target: string; title: string; body: string };

/** Отступ «окна» в затемнении от цели, px (спека: скругление как у цели, отступ 8 px). */
export const HOLE_PAD = 8;
/** Зазор между «окном» и карточкой, px: карточка не перекрывает цель и её рамку. */
const CARD_GAP = 8;
/** Поле от краёв экрана, px (поля экрана на телефоне — 16 px). */
export const EDGE = 16;
/** Наибольшая ширина карточки, px (28rem). */
export const CARD_MAX_WIDTH = 448;

type Rect = Pick<DOMRect, "top" | "left" | "width" | "height" | "bottom">;
type Size = { width: number; height: number };
type Viewport = Size & { bottomInset: number };

/**
 * Место карточки рядом с целью. Сначала под «окном» цели, если не помещается — над ним (цель у нижнего меню), иначе —
 * `"bottom"`: карточка встаёт внизу экрана, над нижним меню, и «Пропустить» видна всегда. `"bottom"` и тогда, когда
 * позицию посчитать нельзя: `NaN`, нулевой прямоугольник цели, карточка шире экрана (крупный шрифт).
 * `bottomInset` — высота нижнего меню от низа экрана (0, если его нет).
 */
export function placeCard(target: Rect, card: Size, viewport: Viewport): { top: number; left: number } | "bottom" {
  const values = [
    target.top,
    target.left,
    target.width,
    target.height,
    target.bottom,
    card.width,
    card.height,
    viewport.width,
    viewport.height,
    viewport.bottomInset,
  ];
  if (!values.every(Number.isFinite)) return "bottom";
  if (target.width <= 0 || target.height <= 0) return "bottom";
  // Допуск 1 px: ширину карточки задаёт слой (экран минус поля), измерение может дать дробь.
  if (card.width > viewport.width - 2 * EDGE + 1) return "bottom";

  const offset = HOLE_PAD + CARD_GAP;
  const maxLeft = Math.max(EDGE, viewport.width - EDGE - card.width);
  const left = Math.min(Math.max(target.left + target.width / 2 - card.width / 2, EDGE), maxLeft);
  const floor = viewport.height - viewport.bottomInset - EDGE;

  const below = target.bottom + offset;
  if (below + card.height <= floor) return { top: below, left };
  const above = target.top - offset - card.height;
  if (above >= EDGE) return { top: above, left };
  return "bottom";
}

/** Прямоугольник есть на экране: числа конечные, ширина и высота больше нуля. */
export function hasBox(rect: Pick<DOMRect, "width" | "height">): boolean {
  return Number.isFinite(rect.width) && Number.isFinite(rect.height) && rect.width > 0 && rect.height > 0;
}

/**
 * Цель шага: первый элемент с `data-guide="<target>"`, который на странице и виден (прямоугольник не нулевой). Версии
 * телефона и компьютера могут обе лежать в разметке, одна из них скрыта — берётся видимая.
 */
export function findTarget(doc: Document, target: string): HTMLElement | null {
  for (const el of doc.querySelectorAll<HTMLElement>("[data-guide]")) {
    if (el.getAttribute("data-guide") === target && el.isConnected && hasBox(el.getBoundingClientRect())) return el;
  }
  return null;
}

/** Шаги, у которых цель есть в DOM, на странице и с ненулевым прямоугольником. */
export function liveSteps(steps: GuideStep[], doc: Document): GuideStep[] {
  return steps.filter((step) => findTarget(doc, step.target) !== null);
}

/**
 * Открыто ли окно над страницей. По спеке — `[role="dialog"][aria-modal="true"]` и `dialog[open]`. Окна kit (Radix
 * `Dialog`, шторка vaul, меню) `aria-modal` не ставят, зато несут `data-state`, пока смонтированы, — в том числе пока
 * закрываются анимацией: подсказка ждёт, пока окно уйдёт из DOM и вернёт фокус. Своя карточка подсказки — без
 * `aria-modal` и `data-state`, её проверка не видит.
 */
export function overlayOpen(doc: Document): boolean {
  return (
    doc.querySelector(
      '[role="dialog"][aria-modal="true"], dialog[open], [role="dialog"][data-state], [role="alertdialog"][data-state], [role="menu"][data-state]',
    ) !== null
  );
}
