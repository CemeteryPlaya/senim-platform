"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { ru } from "@/i18n/ru";
import { formatPhone, getCurrentUser, isCodeTooOften, mayActAsBuyer, parsePhone, requestOtp, switchRole, verifyOtp } from "@/modules/identity";
import { action } from "@/platform/action";
import { digitsOnly } from "@/platform/digits";
import { AppError, fail } from "@/platform/errors";
import { nextStepFor, safeNext } from "../_shell/auth";
import { clientInfo } from "../_shell/client-info";
import { loginChoice } from "../_shell/role-choice";
import { forgetRole, recallRole, rememberRole } from "../_shell/role-cookie";
import { LOGIN_ROLES, loginStepHref, nextForRole } from "./steps";

// Вход — действия гостя: requireUser здесь не нужен (сессии ещё нет); защита — лимиты и попытки в identity, а номер и
// код в журнал не пишутся (identity и логгер их не получают от этих действий). Тексты отказов identity — общие
// (ru.identity.otp.errors через remote-errors.ts); здесь они только раскладываются: неверный код и устаревший код — у поля,
// лимиты — общей ошибкой формы.

const t = ru.app.login;

/** Адрес возврата из формы: пустая строка — нет возврата; проверяет его safeNext. */
const nextField = z.string().max(2000).optional();
const phoneField = z.string().trim().min(1, t.phone.errors.required).max(40);

/**
 * Отказ проверки (VALIDATION) — к полю `field`: экран показывает его под полем. Лимиты (RATE_LIMITED), блокировка и
 * недоступность остаются общей ошибкой формы.
 */
function atField(e: unknown, field: string): unknown {
  if (!(e instanceof AppError) || e.code !== "VALIDATION") return e;
  return new AppError(e.code, e.message, { ...e.details, fieldErrors: { [field]: [e.message] } });
}

/** Шаг 1: что человек хочет сделать. Выбор — в подписанной cookie на сутки; дальше — шаг номера. */
export const chooseRoleAction = action(
  "app.login.chooseRole",
  z.strictObject({ role: z.enum(LOGIN_ROLES, { error: t.role.errors.required }), next: nextField }),
  async ({ role, next }) => {
    await rememberRole(role === "executor" ? "EXECUTOR" : "CLIENT");
    redirect(loginStepHref("phone", nextForRole(role, safeNext(next))));
  },
);

/**
 * «Уже регистрировались? Войти по номеру» на шаге 1: человек входит в свой аккаунт, а не выбирает, что делать. Прежний
 * выбор (сутки в cookie, например «Я мастер» до этого) забывается — иначе вход повёл бы на анкету мастера. Дальше — шаг
 * номера. Действие гостя, как и выбор роли: requireUser не нужен, трогает только cookie вызывающего.
 */
export const haveAccountAction = action("app.login.haveAccount", z.strictObject({ next: nextField }), async ({ next }) => {
  await forgetRole();
  redirect(loginStepHref("phone", safeNext(next)));
});

/**
 * Шаг 2 и «Отправить ещё раз»: код на номер. Ответ одинаков для нового и известного номера — экран не выдаёт, есть ли
 * у номера аккаунт. `shownCode` — код, если identity работает с заглушкой SMS (экран показывает его вместо сообщения).
 * Запрос раньше минуты (otp_too_often; лимит identity — на номер, для нового и известного одинаково) — не ошибка:
 * `alreadySent: true`, экран ведёт на шаг кода с пояснением — прежний код этому номеру ещё действует (человек перезагрузил
 * страницу на шаге кода). Срока и кода в этом ответе нет. Прочие лимиты — ошибка, как прежде.
 */
export const requestCodeAction = action("app.login.requestCode", z.strictObject({ phone: phoneField }), async ({ phone }) => {
  const { ip } = await clientInfo();
  try {
    const sent = await requestOtp({ phone, ip });
    return { phone: formatPhone(sent.phone), expiresAt: sent.expiresAt.toISOString(), shownCode: sent.shownCode, alreadySent: false };
  } catch (e) {
    const parsed = parsePhone(phone);
    if (isCodeTooOften(e) && parsed) return { phone: formatPhone(parsed), expiresAt: null, shownCode: null, alreadySent: true };
    throw atField(e, "phone");
  }
});

/**
 * Шаг 3: проверка кода и начало сессии, затем переход на первый непройденный шаг (согласие, имя), `next`
 * или дом. Код — только 6 цифр после удаления пробелов и прочего (`digitsOnly`): иначе ошибка у поля без вызова identity.
 * Выбор роли у нового человека живёт дальше (первые шаги, затем дом по выбору). У известного номера — по `loginChoice`:
 * выбор выданной, но не активной роли переключает на неё (мастера в деле на покупателя — только к прежним заказам); заказчик без профиля мастера, выбравший «Я мастер», идёт к анкете
 * мастера с выбором; в остальных случаях (и у оператора и замерщика) выбор забывается.
 */
export const verifyCodeAction = action(
  "app.login.verifyCode",
  z.strictObject({
    phone: phoneField,
    code: z.string().max(20).transform(digitsOnly).pipe(z.string().length(6, t.code.errors.format)),
    next: nextField,
  }),
  async ({ phone, code, next }) => {
    const { ip, userAgent } = await clientInfo();
    const verified = await verifyOtp({ phone, code, ip, userAgent }).catch((e: unknown) => {
      throw atField(e, "code");
    });
    const chosen = await recallRole();
    let user = await getCurrentUser();
    if (!user) return fail.unavailable(ru.common.errors.generic);
    if (verified.isNew) redirect(nextStepFor(user, safeNext(next), chosen));
    const choice = loginChoice(user, chosen);
    // «Заказать мебель» выбрал мастер без прежних заказов: в роли покупателя ему делать нечего (ADR-023).
    if (choice.switchTo && (choice.switchTo !== "CLIENT" || (await mayActAsBuyer(user)))) {
      await switchRole(user, choice.switchTo);
      // Активная роль — роль сессии; остальные поля пользователя переключение не меняет.
      user = { ...user, role: choice.switchTo };
    }
    if (!choice.keep) await forgetRole();
    redirect(nextStepFor(user, safeNext(next), choice.keep ? chosen : null));
  },
);
