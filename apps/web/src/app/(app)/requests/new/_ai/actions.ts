"use server";

import { z } from "zod";
import { ru } from "@/i18n/ru";
import { aiEnabled, assistInputSchema, assistRequest, requestVisualization, visualizeInputSchema } from "@/modules/ai";
import { requireUser } from "@/modules/identity";
import { saveDraftStep, stepInputSchema } from "@/modules/requests";
import { action } from "@/platform/action";
import { AppError, fail, isAppError } from "@/platform/errors";
import { v2Message } from "../steps";
import { ASSIST_SCREENS } from "./ai-view";

// Действия помощника ИИ мастера заявки v2 (флаг `ai`) — те же функции модулей, что у v1 (`_components/ai-assistant/
// actions.ts`, `requests/new/AssistantApply.tsx`). Вход — схема модуля, первая строка — роль покупателя; флаг, права на
// заявку (своя, черновик), лимиты и бюджет проверяет модуль ai (выключен — UNAVAILABLE).

/** «Заполнить поля»: текст покупателя → поля на проверку. Заявку не меняет. */
export const assistAction = action("app.requests.ai.assist", assistInputSchema, async (input) => {
  const user = await requireUser("CLIENT");
  return assistRequest(user, input.requestId, input.text);
});

/** «Показать мебель на фото»: иллюстрация в очередь (лимит на заявку и частоту держит модуль). */
export const requestVisualizationAction = action("app.requests.ai.visualize", visualizeInputSchema, async (input) => {
  const user = await requireUser("CLIENT");
  return requestVisualization(user, input.requestId, input.sourceFileId, input.prompt);
});

const assistStep = stepInputSchema.refine((step) => (ASSIST_SCREENS as readonly string[]).includes(step.screen), { error: ru.common.errors.invalid });

const applySchema = z.strictObject({ requestId: z.string().min(1).max(64), steps: z.array(assistStep).min(1).max(ASSIST_SCREENS.length) });

/**
 * «Перенести в заявку»: подтверждённые поля — шагами модуля requests (`saveDraftStep`), по одному и по порядку, как в v1:
 * каждый шаг — своя запись, общей транзакции нет. Сбой посреди переноса оставляет сохранёнными уже прошедшие шаги; повтор
 * сохраняет те же значения. Отказ модуля — словами v2.
 */
export const applyAssistAction = action("app.requests.ai.apply", applySchema, async ({ requestId, steps }) => {
  const user = await requireUser("CLIENT");
  // Помощник работает только при флаге: шаги `type` / `style` / `size` / `materials` без него не сохраняются.
  if (!aiEnabled()) fail.unavailable(ru.ai.errors.disabled);
  try {
    for (const step of steps) await saveDraftStep(user, { requestId, step });
  } catch (e) {
    throw isAppError(e) ? new AppError(e.code, v2Message(e.message), e.details) : e;
  }
});
