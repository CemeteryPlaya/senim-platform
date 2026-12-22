import { handleActionError } from "@/kit";
import type { ActionResult } from "@/platform/action";
import type { ErrorCode } from "@/platform/errors";
import { logger } from "@/platform/logger";

/**
 * Что сделать с ответом действия: успех — данные; уход (вход, согласие, карточка) — уже начат; отказ — текст (и поле).
 * `code` — код отказа сервера; при обрыве сети ответа не было, и кода нет.
 */
export type Handled<T> = { kind: "ok"; data: T } | { kind: "leaving" } | { kind: "error"; error: string; field?: string; code?: ErrorCode | "INTERNAL" };

/**
 * Попытка подписи закончена: сервер ответил отказом на «Я подписал», и эта сессия больше не годится — только начать заново.
 * UNAVAILABLE («подпись ещё не пришла», сервис подписи недоступен) и обрыв сети — сессия прежняя, проверку можно повторить.
 */
export const attemptOver = ({ code }: { code?: ErrorCode | "INTERNAL" }): boolean => code !== undefined && code !== "UNAVAILABLE";

/** Занятость шага подписи: пока вызов идёт, повторное нажатие не уходит. */
export type Gate = { current: boolean };

/**
 * Один вызов действия подписи (чистая часть шагов «от руки» и ЭЦП, без React). Пока идёт прошлый вызов — новый не уходит
 * (`null`). Ответ разбирает `handle`. Отклонённый промис (обрыв сети, сбой сервера) — не исключение, а отказ с текстом
 * сбоя связи (`handleActionError`): кнопка снова доступна, нарисованная подпись и выбранный способ остаются на экране,
 * повтор безопасен — сервер на повторную подпись отвечает тем же успехом (actions.ts, `repeated`). `redirect()` в
 * действии и перезагрузка устаревшей вкладки — уход. Устаревшая вкладка, уже перезагружавшаяся только что, — отказ
 * с текстом «Сайт обновился…»: `SignError` (через `FormError`) рисует к нему кнопку «Обновить». Занятость снимается только при отказе; при успехе и уходе её держит или снимает вызывающий (подпись от руки ждёт
 * смены шага, а начало ЭЦП освобождает сразу).
 */
export async function attempt<T>(
  gate: Gate,
  call: () => Promise<ActionResult<T>>,
  handle: (result: ActionResult<T>) => Handled<T>,
  online?: boolean,
): Promise<Handled<T> | null> {
  if (gate.current) return null;
  gate.current = true;
  let out: Handled<T>;
  try {
    out = handle(await call());
  } catch (error) {
    const view = handleActionError(error, { online });
    if (view === null) return { kind: "leaving" };
    logger.warn("app.sign: action failed", { error });
    out = { kind: "error", error: view.text };
  }
  if (out.kind === "error") gate.current = false;
  return out;
}
