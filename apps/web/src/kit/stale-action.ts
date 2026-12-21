"use client";

import { unstable_isUnrecognizedActionError } from "next/navigation";
import { kit } from "@/i18n/ru/app/kit";
import { failureOf } from "./network";

// Модуль клиентский: `next/navigation` запрещает импорт `unstable_isUnrecognizedActionError` в граф серверных
// компонентов. Сервер через баррель `@/kit` получает лишь клиентские ссылки и эти функции не вызывает;
// вызывают их клиентские обработчики. Чистые проверки, которые нужны и серверной отрисовке (`isStaleText` для
// `FormError`), живут в `network.ts` без директивы (сторож «unstable_isUnrecognizedActionError — только в
// клиентских модулях» в guards.test.ts).

/** Ключ в `sessionStorage`: когда вкладка перезагружалась из-за устаревшего действия (мс от эпохи). */
export const STALE_RELOAD_KEY = "senim:stale-reload";

/** Окно, в котором вторая перезагрузка по той же причине не делается: иначе сбойная выкладка дала бы цикл. */
export const STALE_RELOAD_WINDOW_MS = 30_000;

/** Что подменяют тесты: хранилище, перезагрузка и часы. По умолчанию — `sessionStorage`, `location.reload()` и `Date.now`. */
export type StaleDeps = {
  storage?: Pick<Storage, "getItem" | "setItem">;
  reload?: () => void;
  now?: () => number;
};

/** Что показать человеку после сбоя действия: текст и признак «вкладка устарела» (тогда рядом — кнопка «Обновить»). */
export type ActionErrorView = { text: string; stale: boolean };

/**
 * Сервер не знает действие этой вкладки: она открыта до выкладки, которая пересобрала сайт (Next 16 отвечает заголовком
 * `x-nextjs-action-not-found`, клиент бросает `UnrecognizedActionError`). Только распознаёт, ничего не делает.
 */
export function isStaleAction(error: unknown): boolean {
  return unstable_isUnrecognizedActionError(error);
}

/**
 * Устаревшее действие лечится перезагрузкой страницы — один раз за `STALE_RELOAD_WINDOW_MS`. Сначала метка времени
 * в `sessionStorage`, потом `reload()`: так перезагруженная страница, если сбой повторится, уже не перезагрузится снова.
 * `true` — перезагрузка началась. `false` — ошибка другая, перезагрузка уже была недавно или хранилище недоступно (без
 * метки перезагружать нельзя: не будет защиты от цикла).
 */
export function recoverStaleAction(error: unknown, deps: StaleDeps = {}): boolean {
  if (!isStaleAction(error)) return false;
  const now = (deps.now ?? Date.now)();
  try {
    const storage = deps.storage ?? window.sessionStorage;
    const last = Number(storage.getItem(STALE_RELOAD_KEY));
    const since = now - last;
    if (last > 0 && since >= 0 && since <= STALE_RELOAD_WINDOW_MS) return false;
    storage.setItem(STALE_RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  (deps.reload ?? (() => window.location.reload()))();
  return true;
}

/**
 * Одна точка для сбоя действия, которое запустил человек (форма, окно подтверждения, подпись, кнопка):
 * - `null` — показывать нечего, страница уходит: перезагрузка из-за устаревшего действия или `redirect()` в действии;
 * - `{ stale: true }` — устаревшее действие, а перезагрузка была только что: «Сайт обновился. Обновите страницу»;
 * - `{ stale: false }` — сбой связи: «Нет связи…» (`online === false`) или «Не удалось отправить…» (`failureOf`).
 */
export function handleActionError(error: unknown, opts: { online?: boolean | undefined; deps?: StaleDeps | undefined } = {}): ActionErrorView | null {
  if (isStaleAction(error)) return recoverStaleAction(error, opts.deps) ? null : { text: kit.stale.text, stale: true };
  const text = failureOf(error, opts.online);
  return text === null ? null : { text, stale: false };
}
