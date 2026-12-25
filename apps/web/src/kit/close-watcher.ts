import { useEffect, useEffectEvent } from "react";

/** Нужная окнам часть `CloseWatcher` (стандарт HTML): в типах DOM у TypeScript 5.9 его ещё нет. */
type CloseWatcherLike = { onclose: (() => void) | null; destroy: () => void };

/**
 * Системная «Назад» Android закрывает окно, а не уводит со страницы: пока `active`, её ждёт `CloseWatcher`. Есть он не
 * везде (Chrome 126+; на айфоне системной «Назад» нет) — без него ничего не делает. Внутренний помощник окон kit.
 *
 * Esc сюда не доходит: его гасит само окно (Radix), двойного закрытия нет. Наблюдатель одноразовый — к моменту `close`
 * браузер его уже уничтожил, — поэтому `close` обязан закрыть окно, а запрет закрывать — это `active: false`: такое окно
 * «Назад» не ловит, она достаётся окну под ним или странице.
 */
export function useCloseWatcher(active: boolean, close: () => void): void {
  // Не зависимость эффекта: обработчик окна новый на каждой отрисовке, а пересозданный наблюдатель внешнего окна встал бы
  // после вложенного — и «Назад» закрыла бы не верхнее окно.
  const onClose = useEffectEvent(close);
  useEffect(() => {
    const { CloseWatcher } = window as Window & { CloseWatcher?: new () => CloseWatcherLike };
    if (!active || !CloseWatcher) return;
    let watcher: CloseWatcherLike;
    try {
      watcher = new CloseWatcher();
    } catch {
      return; // Браузер вправе отказать; окно закрывается остальными способами.
    }
    watcher.onclose = () => onClose();
    return () => watcher.destroy();
  }, [active]);
}
