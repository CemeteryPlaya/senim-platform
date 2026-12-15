import { buyerGuides } from "@/i18n/ru/app/buyer-guides";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import type { ScenarioId } from "@/modules/guides";
import type { GuideRole } from "./queue";

/**
 * Сценарии подсказок экранов (спека 2026-12-15, §4.2, §4.3): 1–3 шага, у шага — цель на разметке (`data-guide="<цель>"`)
 * и тексты из зоны роли (`buyerGuides` у покупателя, `masterGuides` у мастера; номер шага — номер текста). Модуль
 * тянет тексты, поэтому его импортирует только ленивый `runtime.tsx` (и тесты), а не оболочка и не экраны.
 *
 * Цель — значение атрибута на элементе экрана. Одна и та же цель может стоять в версиях для телефона и компьютера: слой
 * берёт видимую. Цели нет на странице — шаг пропускается; нет ни одной — сценарий не показывается.
 */

export type ScenarioStep = { target: string; title: string; body: string };
export type Scenario = { id: ScenarioId; role: GuideRole; steps: ScenarioStep[] };

const buyer = buyerGuides.scenarios;
const master = masterGuides.scenarios;

/** Шаг: цель и тексты `{ title, body }` из зоны роли. */
const step = (target: string, text: { title: string; body: string }): ScenarioStep => ({ target, title: text.title, body: text.body });

/** Порядок — как в `SCENARIO_IDS` и в таблице §4.2. */
export const SCENARIOS: readonly Scenario[] = [
  {
    id: "buyer-home",
    role: "CLIENT",
    steps: [
      step("home-primary", buyer["buyer-home"][0]),
      step("first-steps", buyer["buyer-home"][1]),
      step("how-it-works", buyer["buyer-home"][2]),
    ],
  },
  {
    id: "buyer-request-new",
    role: "CLIENT",
    steps: [step("request-step", buyer["buyer-request-new"][0]), step("request-back", buyer["buyer-request-new"][1])],
  },
  {
    id: "buyer-offers",
    role: "CLIENT",
    steps: [step("offers-list", buyer["buyer-offers"][0]), step("offer-card", buyer["buyer-offers"][1])],
  },
  {
    id: "buyer-deal",
    role: "CLIENT",
    steps: [step("deal-now", buyer["buyer-deal"][0]), step("deal-money", buyer["buyer-deal"][1]), step("deal-path", buyer["buyer-deal"][2])],
  },
  {
    id: "buyer-chat",
    role: "CLIENT",
    steps: [step("chat-input", buyer["buyer-chat"][0])],
  },
  {
    id: "master-home",
    role: "EXECUTOR",
    steps: [step("readiness", master["master-home"][0]), step("request-feed", master["master-home"][1])],
  },
  {
    id: "master-request",
    role: "EXECUTOR",
    steps: [step("name-price", master["master-request"][0])],
  },
  {
    id: "master-deal",
    role: "EXECUTOR",
    steps: [step("deal-now", master["master-deal"][0]), step("deal-money", master["master-deal"][1]), step("work-report", master["master-deal"][2])],
  },
  {
    id: "master-profile",
    role: "EXECUTOR",
    steps: [step("readiness", master["master-profile"][0]), step("portfolio", master["master-profile"][1])],
  },
];

/** Сценарий по id; сценарий другой роли не показывается (роль сменили в другой вкладке). */
export function scenarioOf(id: ScenarioId, role: GuideRole): Scenario | null {
  const found = SCENARIOS.find((s) => s.id === id);
  return found && found.role === role ? found : null;
}

/** Все цели сценариев без повторов, по порядку таблицы. */
export function scenarioTargets(): string[] {
  return [...new Set(SCENARIOS.flatMap((s) => s.steps.map((item) => item.target)))];
}

/**
 * Цели, которые ставят на разметку задачи B4 (покупатель) и B5 (мастер). Тест сценариев пропускает их и следит, чтобы
 * в списке не было лишних: цель появилась на разметке — убрать её отсюда. Последний коммит B5 удаляет список целиком.
 */
export const PENDING_TARGETS: readonly string[] = [
  "how-it-works",
  "home-primary",
  "first-steps",
  "request-step",
  "request-back",
  "offers-list",
  "offer-card",
  "deal-now",
  "deal-money",
  "deal-path",
  "chat-input",
  "readiness",
  "request-feed",
  "name-price",
  "work-report",
  "portfolio",
];
