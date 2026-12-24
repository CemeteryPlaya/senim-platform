"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { isPersonError, requireUser, type CurrentUser } from "@/modules/identity";
import {
  agreeToContract,
  approveProject,
  cancelRequest,
  cancelRequestSchema,
  depositRefSchema,
  getClientRequest,
  markDepositPaid,
  measurementNoDeal,
  noDealSchema,
  OFFER_SORTS,
  projectRefSchema,
  repeatRequest,
  repeatRequestSchema,
  requestProjectChanges,
  requestProjectChangesSchema,
  type OfferSort,
} from "@/modules/requests";
import { action } from "@/platform/action";
import { isAppError } from "@/platform/errors";
import { bothOrNeither, identityFields } from "../../_parts/buyer-identity";
import { forBuyer, identityInput } from "../../_parts/identity-input";
import { repeatedHref } from "../new/steps";
import { sortHref } from "./_parts/card-view";
import { preFailure } from "./_parts/pre-failure";

// Действия карточки заявки покупателя (v2). Свои обёртки над теми же функциями модуля, что и в v1: схема zod,
// затем `requireUser("CLIENT")` первой строкой; права на конкретную заявку проверяет модуль.

/** Отмена заявки; повтор (двойное нажатие, вторая вкладка) модуль отвечает CONFLICT: эффект один. */
export const cancelRequestAction = action("requests.card.cancel", cancelRequestSchema, async (input) => {
  const user = await requireUser("CLIENT");
  await cancelRequest(user, input);
});

/** «Отправить заново с изменениями»: черновик с ответами отменённой заявки и переход к нему; повтор — тот же черновик. */
export const repeatRequestAction = action("requests.card.repeat", repeatRequestSchema, async (input) => {
  const user = await requireUser("CLIENT");
  const { requestId, ...marks } = await repeatRequest(user, input);
  redirect(repeatedHref(requestId, marks));
});

const sortSchema = z.strictObject({ requestId: cancelRequestSchema.shape.requestId, sort: z.enum(OFFER_SORTS) });

const sortRedirect = action("requests.card.sort", sortSchema, async ({ requestId, sort }) => {
  await requireUser("CLIENT");
  redirect(sortHref(requestId, sort));
});

/**
 * Выбор сортировки предложений: сегмент переключателя — кнопка формы (`bind(null, заявка, сортировка)`; вторым
 * аргументом приходит FormData формы, он не нужен). Сортировка живёт в адресе (`?sort=`) — ссылкой можно поделиться,
 * «Назад» возвращает к прежнему порядку.
 */
export async function chooseOfferSort(requestId: string, sort: OfferSort): Promise<void> {
  await sortRedirect({ requestId, sort });
}

// ─── Сценарии до оферты (флаг preContractFlows) ──────────────────────────────
// Те же схемы и функции модуля requests, что у прежних действий v1 (`requests/actions.ts`,
// `_components/pre-contract/actions.ts`). Флаг, сценарий заявки, своя заявка и шаг проверяет модуль (переход по таблице,
// условный UPDATE по статусу): повтор и двойное нажатие — отказ модуля, второго эффекта нет. Тексты отказов — экрана
// покупателя (`preFailure`): в текстах модуля v1 «заказчик», «договор», «исполнитель».

/** Обёртка шага: роль покупателя первой строкой, вызов модуля, отказ — текстом экрана покупателя. */
function step<S extends z.ZodType, T>(name: string, schema: S, run: (user: CurrentUser, input: z.output<S>) => Promise<T>) {
  return action(name, schema, async (input: z.output<S>) => {
    const user = await requireUser("CLIENT");
    try {
      return await run(user, input);
    } catch (e) {
      throw preFailure(e);
    }
  });
}

/** «Я внёс залог мастеру напрямую» (сценарий «Залог за замер»): сервис только отмечает шаг, деньги идут мастеру. */
export const markDepositPaidAction = step("app.buyerPre.markDepositPaid", depositRefSchema, async (user, input) => {
  await markDepositPaid(user, input);
});

/** «Утвердить проект»: итог проекта станет ценой оферты (в «оферте до замера» — фиксируется в допуске). */
export const approveProjectAction = step("app.buyerPre.approveProject", projectRefSchema, async (user, input) => {
  await approveProject(user, input);
});

/** «Внести изменения» в проект: комментарий мастеру (3..1000 знаков — схема модуля, ошибка у поля). */
export const requestProjectChangesAction = step("app.buyerPre.requestProjectChanges", requestProjectChangesSchema, async (user, input) => {
  await requestProjectChanges(user, input);
});

/** «Сделка не состоится» после выезда мастера: предложение отклоняется, заявка снова открыта; плата за выезд — только запись. */
export const measurementNoDealAction = step("app.buyerPre.noDeal", noDealSchema, async (user, input) => {
  await measurementNoDeal(user, input);
});

/**
 * Вход согласия: заявка и — у покупателя без ФИО и ИИН — они же плоскими полями (оба или ни одного; только ИИН — когда ФИО
 * уже записано). `identity` для модуля (`agreeToContractSchema`) собирает обработчик.
 */
const agreeSchema = z.strictObject({ requestId: cancelRequestSchema.shape.requestId, ...identityFields }).superRefine(bothOrNeither);

/**
 * «Согласен, перейти к оферте»: заявка → CONTRACTING, сделку с офертой по итоговой цене создаёт модуль в той же транзакции.
 * Покупатель без ФИО и ИИН присылает их здесь же (без них сделка не создаётся); ошибки личности — у полей ФИО и ИИН, не
 * «шаг изменился» (их пропускает `preFailure`). Повтор после того, как первое согласие прошло (двойное нажатие, обрыв
 * связи), — та же сделка: второй сделки нет.
 */
export const agreeToOfferAction = step("app.buyerPre.agree", agreeSchema, async (user, { requestId, fullName, iin }) => {
  try {
    return await agreeToContract(user, { requestId, identity: identityInput(user, { fullName, iin }) });
  } catch (e) {
    if (isPersonError(e)) throw forBuyer(e);
    if (isAppError(e) && e.code === "CONFLICT") {
      const r = await getClientRequest(user, requestId).catch(() => null);
      if (r?.deal && (r.status === "CONTRACTING" || r.status === "CLOSED")) return { dealId: r.deal.id };
    }
    throw e;
  }
});
