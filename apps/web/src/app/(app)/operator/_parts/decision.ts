"use client";

import { useRouter } from "next/navigation";
import type { RefObject } from "react";
import { toast, useQueueDecision } from "@/kit";

/**
 * Решение принято (форма ответила успехом): итог — тостом, он виден, где бы ни стояла карточка (своя живая область у
 * тоста есть, второй не нужно). В очереди решений фокус после обновления экрана уходит на соседнюю карточку (`anchor` —
 * элемент внутри карточки: форма или обёртка кнопок; форма в окне живёт в портале и карточку не находит). Затем экран
 * обновляется: решённая карточка уходит, число очереди меняется. Двойное решение гасит модуль (CONFLICT), не этот помощник.
 */
export function useDecisionDone(anchor: RefObject<HTMLElement | null>): (text: string) => void {
  const decided = useQueueDecision();
  const router = useRouter();
  return (text) => {
    toast(text);
    decided?.(anchor.current);
    router.refresh();
  };
}
