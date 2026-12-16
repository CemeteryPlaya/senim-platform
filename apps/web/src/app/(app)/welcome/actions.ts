"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { displayNameField, requireUser, setOwnDisplayName } from "@/modules/identity";
import { action } from "@/platform/action";
import { nextStepFor, safeNext } from "../_shell/auth";
import { shellChanged } from "../_shell/onboarding";
import { to } from "../_shell/paths";
import { becomingMaster } from "../_shell/role-choice";
import { forgetRole, recallRole } from "../_shell/role-cookie";

/**
 * Имя — правило то же, что в identity (displayNameField: пусто — «Напишите имя», прочее — «Имя — от 1 до 60 символов, с
 * буквами»), ошибка у поля до обращения к identity. `change` — "1" в режиме смены имени из «Моих данных».
 */
const schema = z.strictObject({
  name: displayNameField,
  next: z.string().max(2000).optional(),
  change: z.string().max(1).optional(),
});

/** «Мои данные» — куда возвращает смена имени. */
const MY_DATA = to("/profile/data");

/**
 * «Продолжить» на экране «Как к вам обращаться?». Вход — requireUser заказчика или мастера (identity отвечает сотруднику
 * role_forbidden): без согласия — CONSENT_REQUIRED (форма уводит на согласие), без сессии — UNAUTHENTICATED. Имя
 * сохраняет identity (ключ идемпотентности — в модуле), ответ — в проекцию. Шапка (монограмма) и оболочка могли
 * смениться — layout перерисовывается (shellChanged).
 *
 * Смена из «Моих данных» (`change=1`) — возврат туда. Шаг входа (последний): выбор роли на входе забывается, кроме того,
 * кто идёт к профилю мастера (`becomingMaster`: ему выбор нужен до отправки анкеты); дальше — `next` или дом с учётом
 * выбора (nextStepFor). Пользователь прочитан до записи (кэш на время запроса), поэтому имя дописывается — иначе шаг
 * вёл бы сам на себя.
 */
export const nameAction = action("app.welcome.name", schema, async ({ name, next, change }) => {
  const user = await requireUser("CLIENT", "EXECUTOR");
  const displayName = await setOwnDisplayName(user, name);
  shellChanged();
  if (change === "1") redirect(MY_DATA);
  const chosen = await recallRole();
  if (!becomingMaster(user, chosen)) await forgetRole();
  redirect(nextStepFor({ ...user, displayName }, safeNext(next), chosen));
});
