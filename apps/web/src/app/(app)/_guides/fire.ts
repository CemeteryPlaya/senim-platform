"use client";

import { isStaleAction } from "@/kit";
import type { GuideKey } from "@/modules/guides";
import { logger } from "@/platform/logger";
import { markGuideAction } from "./actions";
import { closeInTab } from "./memory";

/**
 * Фоновая отметка подсказки (спека 2026-12-15, §4.3, R8): «Понятно», «Пропустить», «Начать», «Готово», готовность
 * профиля. Единственный клиентский вызов `markGuideAction` для таких отметок. Сначала ключ запоминает вкладка (подсказка
 * не вернётся при «Назад»), потом — сервер. Сбой отметки человеку не показывается и экран не трогает: ни перезагрузки,
 * ни границы ошибок, ни исключения. Устаревшая вкладка (сервер не знает действие) — молча: новая вкладка возьмёт отметки
 * с сервера. `router.refresh()` не вызывается (§4.3).
 */
export function fireMark(key: GuideKey): void {
  closeInTab(key);
  const report = (error: unknown) => {
    if (!isStaleAction(error)) logger.warn("guides.mark.failed", { key, error });
  };
  try {
    void markGuideAction(key).then((result) => {
      if (!result.ok) logger.warn("guides.mark.refused", { key, code: result.code });
    }, report);
  } catch (error) {
    report(error);
  }
}
