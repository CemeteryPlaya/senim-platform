import type { GuideKey, ScenarioId } from "@/modules/guides";

/**
 * Очередь показа подсказок за одну загрузку экрана (спека 2026-12-15, §4.1–§4.5, R6): не больше одного окна. Чистые
 * функции и типы без текстов и без React — их берут и лёгкий `GuideMount` (решить, грузить ли `runtime`), и сервер
 * (`screen.ts`). Тексты, сценарии и слой подсказок — в ленивом `runtime.tsx`.
 */

/** Роли с подсказками (R5): покупатель и мастер. */
export type GuideRole = "CLIENT" | "EXECUTOR";

/** «Готово», которое экран может показать: ключ отметки, заголовок и строка «что дальше» (без сумм и процентов). */
export type PendingMilestone = { key: GuideKey; title: string; next: string };

/** Что показать: знакомство роли, «Готово» или сценарий экрана (`manual` — запуск из листа, без учёта отметок). */
export type GuideShow =
  | { kind: "intro"; role: GuideRole; manual: boolean }
  | { kind: "milestone"; milestone: PendingMilestone }
  | { kind: "scenario"; scenario: ScenarioId; manual: boolean };

export type QueueInput = {
  role: GuideRole;
  scenario: ScenarioId | null;
  /** Отметки с сервера (только нужные экрану). */
  marks: readonly GuideKey[];
  /** Экран — первая главная роли: здесь показывается знакомство. */
  intro: boolean;
  milestones: readonly PendingMilestone[];
  /** «Не показывать подсказки»: выбор человека в этой вкладке важнее отметки, с которой пришёл экран. */
  off: boolean;
  /** Ключ закрыт в этой вкладке (память вкладки важнее пропа: «Назад» из кэша роутера несёт старые отметки). */
  closed: (key: GuideKey) => boolean;
};

/**
 * Одно окно за загрузку экрана, по порядку:
 * 1. знакомство — если экран его показывает и нет `intro:<роль>`;
 * 2. иначе первое «Готово», которого ещё нет;
 * 3. иначе сценарий экрана — если нет `guide:<сценарий>`.
 * При `guides:off` — ничего, в том числе «Готово». `null` — показывать нечего.
 */
export function pickShow(input: QueueInput): GuideShow | null {
  if (input.off) return null;
  const seen = (key: GuideKey) => input.marks.includes(key) || input.closed(key);
  if (input.intro && !seen(`intro:${input.role}`)) return { kind: "intro", role: input.role, manual: false };
  const milestone = input.milestones.find((m) => !seen(m.key));
  if (milestone) return { kind: "milestone", milestone };
  if (input.scenario && !seen(`guide:${input.scenario}`)) return { kind: "scenario", scenario: input.scenario, manual: false };
  return null;
}

/** Ключ отметки окна: его ставит любое закрытие знакомства и «Готово», а у сценария — «Понятно», «Пропустить», нажатие на цель. */
export function markOf(show: GuideShow): GuideKey {
  switch (show.kind) {
    case "intro":
      return `intro:${show.role}`;
    case "milestone":
      return show.milestone.key;
    case "scenario":
      return `guide:${show.scenario}`;
  }
}
