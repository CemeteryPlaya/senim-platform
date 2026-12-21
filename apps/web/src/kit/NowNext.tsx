import type { ReactNode } from "react";
import { kit } from "@/i18n/ru/app/kit";
import { Card } from "./Card";
import { cn } from "./cn";

export type NowNextProps = {
  now: { title: string; body?: string };
  /** Что будет после: одна короткая строка. */
  next?: string;
  /**
   * Главное действие внутри карточки — только на компьютере (разбор 3.6: «кнопка внутри»), обычно `ActionDock` с одной
   * кнопкой. На телефоне действие живёт в доке в конце экрана, сюда его не передают.
   */
  action?: ReactNode;
};

/**
 * «Что сейчас происходит»: первая карточка сделки и заявки. «Дальше» — в той же карточке под разделителем: мелкая
 * серая подпись, как у «Сейчас», и строка обычным весом. Подпись «Сейчас» — только в паре с «Дальше»: одна она ничего не
 * противопоставляет (без `next` карточка — заголовок и текст). Обычная разметка без role="status": блок есть на странице
 * с загрузки, а живая область объявляла бы его при каждой подстановке данных.
 */
export function NowNext({ now, next, action }: NowNextProps) {
  const t = kit.nowNext;
  return (
    <Card as="section">
      {next && <p className="text-small text-muted">{t.now}</p>}
      <h2 className={cn("text-headline text-ink", next && "mt-1")}>{now.title}</h2>
      {now.body && <p className="mt-1 text-sub text-muted">{now.body}</p>}
      {next && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-small text-muted">{t.next}</p>
          <p className="mt-1 text-body text-ink">{next}</p>
        </div>
      )}
      {action && <div className="mt-4">{action}</div>}
    </Card>
  );
}
