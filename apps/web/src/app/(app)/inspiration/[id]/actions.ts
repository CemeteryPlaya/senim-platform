"use server";

import { z } from "zod";
import { featuredSchema, setPortfolioFeatured } from "@/modules/companies";
import { requireUser } from "@/modules/identity";
import { action } from "@/platform/action";

/**
 * «В подборку» / «Убрать из подборки» на работе «Вдохновения» — только оператор (как в v1). Флаг `inspiration`, роль и
 * повтор (тот же результат, без второй записи в журнал) проверяет модуль.
 */
export const setFeaturedAction = action("app.inspiration.setFeatured", z.unknown().pipe(featuredSchema), async (input) => {
  const user = await requireUser("OPERATOR");
  await setPortfolioFeatured(user, input);
});
