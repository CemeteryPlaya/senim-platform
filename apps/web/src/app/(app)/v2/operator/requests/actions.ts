"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/modules/identity";
import { allowOfferRetry, allowOfferRetrySchema, assignSiteMeasurer, assignSiteMeasurerSchema } from "@/modules/requests";
import { action } from "@/platform/action";

// Сценарии до оферты в разделе «Заявки» оператора (флаг preContractFlows): те же схемы и функции модуля requests, что у
// действий v1 (`_components/pre-contract/actions.ts`). Роль — первой строкой; флаг, сценарий заявки и статус проверяет
// модуль: повтор и гонка — отказ CONFLICT (один замер на заявку, одно разрешение на попытку), второго эффекта нет.

/** Назначить замерщика на заявку сценария «Замерщик». */
export const assignSiteMeasurerAction = action("app.operator.assignSiteMeasurer", assignSiteMeasurerSchema, async (input) => {
  const user = await requireUser("OPERATOR");
  await assignSiteMeasurer(user, input);
  revalidatePath("/(app)/v2/operator/requests", "page");
});

/** Разрешить мастеру повторное предложение по заявке (причина — в журнал). */
export const allowOfferRetryAction = action("app.operator.allowOfferRetry", allowOfferRetrySchema, async (input) => {
  const user = await requireUser("OPERATOR");
  await allowOfferRetry(user, input);
  revalidatePath("/(app)/v2/operator/requests", "page");
});
