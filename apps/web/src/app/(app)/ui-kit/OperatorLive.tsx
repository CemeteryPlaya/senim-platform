"use client";

import { useState } from "react";
import { kit as kitTexts } from "@/i18n/ru/app/kit";
import { Button, DecisionQueue, QueueCard, toast, useQueueDecision } from "@/kit";

const t = kitTexts.showcase.operator;

/** Кнопка решения в карточке образца: говорит итог тостом и убирает карточку (как обновление экрана после действия). */
function Decide({ n, onDone }: { n: number; onDone: (n: number) => void }) {
  const decided = useQueueDecision();
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={(event) => {
        toast(t.queueDone(n));
        decided?.(event.currentTarget);
        onDone(n);
      }}
    >
      {t.queueDecide}
    </Button>
  );
}

/** Очередь решений: после «Решить» итог тостом, фокус — на заголовок следующей карточки, в конце — на пустое состояние. */
export function QueueSample() {
  const [items, setItems] = useState([41, 38, 35]);
  const done = (n: number) => setItems((current) => current.filter((item) => item !== n));
  return (
    <DecisionQueue count={items.length} label={t.queueLabel} empty={{ title: t.queueEmptyTitle, body: t.queueEmptyBody }}>
      {items.map((n) => (
        <QueueCard key={n} title={t.queueItem(n)} meta={t.queueBody}>
          <div>
            <Decide n={n} onDone={done} />
          </div>
        </QueueCard>
      ))}
    </DecisionQueue>
  );
}
