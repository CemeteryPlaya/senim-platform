"use server";

import { z } from "zod";
import { requireUser } from "@/modules/identity";
import { checkIdentity, identityCheckSchema } from "@/modules/operator";
import { action } from "@/platform/action";

/**
 * «Показать ИИН полностью» (ADR-021): ФИО, ИИН и реквизиты одного человека — только оператору со вторым фактором и только по
 * нажатию: в разметке страницы их нет. Просмотр пишется в журнал (модуль); ответ не логируется.
 */
export const checkIdentityAction = action("app.operator.checkIdentity", z.unknown().pipe(identityCheckSchema), async (input) => {
  const user = await requireUser("OPERATOR");
  return checkIdentity(user, input);
});
