"use server";

import { showcaseSchema } from "@/modules/deal-core";
import { requireUser } from "@/modules/identity";
import { action } from "@/platform/action";
import { saveShowcase } from "./_parts/save-showcase";

// Выбор покупателя: что из оконченной сделки видно в профиле мастера. Схема zod, затем `requireUser("CLIENT")` первой
// строкой; «ваша сделка», «окончена с офертой» и доступность адреса проверяет модуль (deal-core). Повтор с тем же
// содержимым ничего не пишет. При флаге dealPortfolio «фото» уведомляет мастера (`saveShowcase`).

/** «Сохранить»: фото, стоимость, место (не показывать или только город, ADR-016) и подпись отзыва. */
export const saveShowcaseAction = action("app.deal.showcase", showcaseSchema, async (input) => {
  const user = await requireUser("CLIENT");
  await saveShowcase(user, input);
});
