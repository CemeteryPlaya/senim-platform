"use client";

import { useEffect } from "react";
import { forgetSaved } from "./_parts/draft-storage";

/**
 * Анкету приняли — черновик вкладки больше не нужен. Забывает его экран статуса, а не сама анкета при отправке: ответ может
 * не прийти (сессия истекла, страница перезагрузилась), и тогда анкета должна помнить, что ИИН меняли, — иначе она молча
 * ушла бы с прежним.
 */
export function ForgetDraft({ storageKey }: { storageKey: string }) {
  useEffect(() => forgetSaved(storageKey), [storageKey]);
  return null;
}
