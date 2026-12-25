"use client";

import { useEffect } from "react";
import { Notice } from "@/kit";
import { forgetDraft } from "../../new/wizard-memory";

/**
 * Разовая плашка «Заявка отправлена». После показа убирает `?sent=1` из адреса без перезагрузки и без нового запроса к
 * серверу (`history.replaceState` Next синхронизирует с роутером): плашка остаётся на экране, а при обновлении страницы
 * или возврате по истории уже не появляется. Заявка ушла — ввод шагов мастера, сохранённый во вкладке, больше не нужен.
 */
export function SentNotice({ requestId, title, text, href }: { requestId: string; title: string; text: string; href: string }) {
  useEffect(() => {
    window.history.replaceState(window.history.state, "", href);
    forgetDraft(requestId);
  }, [href, requestId]);
  return (
    <Notice tone="info" title={title}>
      {text}
    </Notice>
  );
}
