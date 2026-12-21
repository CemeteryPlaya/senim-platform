import "server-only";

// Публичный API подсказок и прогресса (спека 2026-12-15, §4.6): перечень ключей отметок и сами отметки человека.
// Клиентский код берёт отсюда только `import type`.

export { GUIDE_KEY_MAX, guideKeySchema, isGuideKey, SCENARIO_IDS, type DealMilestone, type GuideKey, type ScenarioId } from "./keys";
export { guideState, markGuide, unmarkGuide, type GuideState } from "./marks";
