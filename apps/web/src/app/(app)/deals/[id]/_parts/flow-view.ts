import { ru } from "@/i18n/ru";
import type { StepState } from "@/kit";
import type { FlowProgress } from "@/modules/requests";

// Этапы заявки сценария до оферты на карточке сделки (флаг preContractFlows; в v1 — `DealFlowSteps`). Чистая функция:
// шаги и текущий — из `getFlowProgress` модуля requests (таблица FLOW_STEPS), подписи — `ru.app.preContractFlow`.

const t = ru.app.preContractFlow;

export type FlowView = { title: string; caption: string; items: { label: string; state: StepState }[] };

/** Шкала этапов; путь ТЗ (сценария нет, `current: null`) и нет данных — `null`, блока нет. */
export function flowView(progress: FlowProgress | null): FlowView | null {
  if (progress === null || progress.current === null) return null;
  const at = progress.steps.indexOf(progress.current);
  return {
    title: t.title,
    caption: t.flow(t.flows[progress.flow]),
    items: progress.steps.map((step, index) => ({ label: t.steps[step], state: index < at ? "done" : index === at ? "current" : "todo" })),
  };
}
