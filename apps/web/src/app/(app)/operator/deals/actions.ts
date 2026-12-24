"use server";

import { z } from "zod";
import { requireUser } from "@/modules/identity";
import { dealSearchSchema, searchOperatorDeals } from "@/modules/operator";
import { action } from "@/platform/action";

/**
 * Поиск сделки по имени или телефону стороны. Действие, а не параметр адреса: запрос — персональные данные, а адрес остаётся
 * в журналах прокси и истории браузера. В наш журнал запрос тоже не пишется. Наружу — только то, что показывает список.
 */
export const searchDealsAction = action("app.operator.searchDeals", z.unknown().pipe(dealSearchSchema), async (input) => {
  const user = await requireUser("OPERATOR");
  const deals = await searchOperatorDeals(user, input);
  return deals.map(({ id, number, title, status, awaitsBank, clientName, executorName }) => ({ id, number, title, status, awaitsBank, clientName, executorName }));
});
