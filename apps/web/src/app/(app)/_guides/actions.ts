"use server";

import { z } from "zod";
import { guideKeySchema, guideState, markGuide, unmarkGuide } from "@/modules/guides";
import { requireUser } from "@/modules/identity";
import { action } from "@/platform/action";

/**
 * Отметки подсказок (спека 2026-12-15, §4.6): только покупатель и мастер (R5). Сначала схема, затем сессия и роль — первой
 * строкой обработчика. Повтор безопасен; лимит — в модуле. `router.refresh()` после отметки не нужен (§4.3): вкладка помнит
 * закрытое сама, новая вкладка получит отметки с сервера.
 */

/** «Понятно», «Пропустить», «Начать», готовность профиля, «Не показывать подсказки» — ключ из перечня. */
export const markGuideAction = action("guides.mark", guideKeySchema, async (key) => {
  const user = await requireUser("CLIENT", "EXECUTOR");
  await markGuide(user, key);
});

/** «Показывать подсказки снова»: снимает только «Не показывать подсказки». */
export const unmarkGuidesOffAction = action("guides.unmarkOff", z.void(), async () => {
  const user = await requireUser("CLIENT", "EXECUTOR");
  await unmarkGuide(user, "guides:off");
});

/** Лист «Как это работает» на экране без подсказок: какой пункт показать — «Не показывать» или «Показывать снова». */
export const guidesStateAction = action("guides.state", z.void(), async (): Promise<{ off: boolean }> => {
  const user = await requireUser("CLIENT", "EXECUTOR");
  return { off: (await guideState(user.id)).marks.has("guides:off") };
});
