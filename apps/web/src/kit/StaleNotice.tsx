"use client";

import { useEffect, useState } from "react";
import { kit } from "@/i18n/ru/app/kit";
import { Button } from "./Button";
import { Notice } from "./Notice";
import { isStaleAction, recoverStaleAction, type StaleDeps } from "./stale-action";

/**
 * «Сайт обновился. Обновите страницу» и кнопка «Обновить» (`location.reload()`, 48 px): вкладка открыта до выкладки,
 * сервер не знает её действие, а сама страница уже перезагружалась только что (`recoverStaleAction`). Вид — плашка
 * `Notice` (как поле ошибки формы), появляется после действия — `role="alert"`. Кнопка второстепенная: главное
 * действие экрана остаётся одно.
 */
export function StaleNotice() {
  return (
    <Notice tone="warn" live>
      <p>{kit.stale.text}</p>
      <div>
        <Button variant="secondary" onClick={() => window.location.reload()}>
          {kit.stale.reload}
        </Button>
      </div>
    </Notice>
  );
}

/** Что рисует граница ошибок: `deciding` — ничего (устаревшее действие: решение ещё не принято или идёт перезагрузка), `stale` — `StaleNotice`, `error` — свой экран. */
export type StaleRecovery = "deciding" | "stale" | "error";

/**
 * Граница ошибок (`error.tsx`, `global-error.tsx`) и устаревшее действие: ошибку `<form action={…}>` и `startTransition`
 * без `catch` Next отдаёт сюда. После монтирования — `recoverStaleAction`: перезагрузка (рисовать нечего), иначе
 * `stale` для устаревшего действия (перезагрузка была только что; «Повторить» бы не помог — `retry()` не перезагружает
 * страницу) или `error` для прочих. `deps` подменяют тесты.
 *
 * Начальное состояние считается сразу: прочая ошибка — `error` уже в первой отрисовке (экран сбоя с «На главную» есть
 * в HTML до гидратации и без JS — у `global-error` это последний рубеж); `deciding` — только для устаревшего действия,
 * чтобы экран ошибки не мигнул перед перезагрузкой. Устаревшее действие бывает только в браузере, поэтому серверная
 * и первая клиентская отрисовки совпадают.
 */
export function useStaleRecovery(error: unknown, deps?: StaleDeps): StaleRecovery {
  const [state, setState] = useState<StaleRecovery>(() => (isStaleAction(error) ? "deciding" : "error"));
  useEffect(() => {
    // Решение — только в браузере (sessionStorage, перезагрузка), поэтому после монтирования, а не при отрисовке.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(recoverStaleAction(error, deps) ? "deciding" : isStaleAction(error) ? "stale" : "error");
    // deps — подмена в тестах, одна на всё время жизни.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);
  return state;
}
