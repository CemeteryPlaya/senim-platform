"use client";

import { useEffect } from "react";
import { markReadAboutAction } from "../notifications/actions";

/**
 * Человек открыл сделку или заявку — её уведомления прочитаны. Действием из браузера, а не при отрисовке: страницу,
 * загруженную заранее (наведение на ссылку), человек ещё не видел. Действие обновляет и число на колокольчике. Не
 * удалось — ничего страшного: уведомления останутся непрочитанными.
 */
export function MarkRead({ path }: { path: string }) {
  useEffect(() => {
    void markReadAboutAction({ path }).catch(() => undefined);
  }, [path]);
  return null;
}
