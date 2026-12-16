"use client";

import { useEffect } from "react";
import { Card, Progress, TextLink } from "@/kit";
import { fireMark } from "../../_guides/fire";
import type { ReadinessView } from "./readiness-view";

/** Отметка «человек видел готовность меньше 100%» (R11): без неё «Профиль готов» не показывается. */
const PARTIAL = "progress:profile-partial";

/**
 * Готовность профиля мастера (спека 2026-12-15, §4.5) — на главной мастера и во вкладке «Профиль»: подпись «Профиль готов
 * на N%», полоса и одна строка «Следующий шаг: … — <что это даст>» (ссылкой, если шаг — не главное действие экрана). На
 * 100% блока нет. После показа меньше 100% клиент ставит отметку `progress:profile-partial` (R11: предзагрузка экрана
 * компонент не монтирует, поэтому отметку не ставит). Карточка — цель подсказки `readiness`.
 *
 * Отметка уходит при каждой загрузке экрана, пока сервер её не подтвердил (`seen` — она есть в прочитанных экраном
 * отметках); память вкладки здесь не спрашивается (I2 итогового ревью B): потерянный запрос (перезагрузка, нет сети)
 * повторяется в следующий раз, иначе «Профиль готов» не показался бы никогда. Подтверждённая — вызова нет.
 */
export function ReadinessBlock({ view, seen }: { view: ReadinessView; seen: boolean }) {
  const partial = view.percent < 100;
  useEffect(() => {
    if (partial && !seen) fireMark(PARTIAL);
  }, [partial, seen]);
  if (!partial) return null;
  return (
    <div data-guide="readiness" className="rounded-card">
      <Card as="section">
        <h2 className="text-headline text-ink">{view.label}</h2>
        <div className="mt-3">
          <Progress value={view.done} max={view.total} label={view.label} />
        </div>
        {view.next && (
          <div className="mt-2">{view.next.href ? <TextLink href={view.next.href}>{view.next.text}</TextLink> : <p className="py-3 text-body text-ink">{view.next.text}</p>}</div>
        )}
      </Card>
    </div>
  );
}
