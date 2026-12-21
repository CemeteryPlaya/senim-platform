import type { ReactNode } from "react";
import { kit } from "@/i18n/ru/app/kit";
import { BackLink, type BackLinkProps } from "./BackLink";
import { Progress } from "./Progress";
import { TitleAction } from "./TitleAction";

export type WizardHeaderProps = {
  step: number;
  total: number;
  title: string;
  back?: BackLinkProps;
  /** Уровень заголовка: 1 по умолчанию; 2 — когда на странице `<h1>` уже есть (образец в витрине). */
  headingLevel?: 1 | 2;
  /**
   * Своя кнопка справа в строке заголовка (как `trailing` у PageTitle), например «Как это работает» на телефоне.
   * Не помещается рядом с заголовком (крупный шрифт) — уходит под него, к правому краю.
   */
  action?: ReactNode;
};

/** Шапка шага мастера: «Шаг N из M», полоса и единственный `<h1>` экрана (PageTitle рядом не нужен). */
export function WizardHeader({ step, total, title, back, headingLevel = 1, action }: WizardHeaderProps) {
  const Heading = headingLevel === 2 ? "h2" : "h1";
  const t = kit.wizard;
  const hasSteps = Number.isFinite(total) && total > 0;
  const current = hasSteps ? Math.min(Math.max(Math.round(step) || 1, 1), total) : 0;
  return (
    <header className="flex flex-col gap-2">
      {back && <BackLink {...back} />}
      {hasSteps && (
        <>
          <p className="text-sub text-muted">{t.step(current, total)}</p>
          <Progress value={current} max={total} label={t.progressLabel} />
        </>
      )}
      {/* Своя кнопка экрана (`action`) и действие оболочки (колокольчик корневого экрана вкладки) — справа в строке
          заголовка, как у PageTitle. */}
      <div className="mt-2 flex flex-wrap items-start gap-x-3 gap-y-2">
        <Heading className="max-w-full flex-1 text-title text-ink">{title}</Heading>
        {action && <div className="-my-1.5 ml-auto flex shrink-0 items-center gap-1">{action}</div>}
        <TitleAction className="-my-1.5 ml-auto flex shrink-0 items-center gap-1" />
      </div>
    </header>
  );
}
