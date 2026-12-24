"use server";

import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";
import { ru } from "@/i18n/ru";
import {
  getOwnContacts,
  isCodeTooOften,
  isEmailCodeAlreadySent,
  isEmailCodeExpired,
  requestEmailCode,
  requireUser,
  verifyEmailCode,
} from "@/modules/identity";
import { action } from "@/platform/action";
import { digitsOnly } from "@/platform/digits";
import { AppError } from "@/platform/errors";
import { safeNext } from "../_shell/auth";
import { emailDoneHref } from "./steps";

// Почта — не шаг входа (спека входа «телефон + имя», п. 5): экран открывается из «Контактов» профиля и из анкеты мастера
// (`next`). Адрес и код в журнал не пишутся (действия ничего не логируют, модуль identity логирует причины без адреса);
// адрес не уходит в адрес страницы. Отказы identity (неверный, устаревший код, попытки, лимиты) — тексты
// ru.app.login.email.errors через remote-errors.ts: по коду — у поля `code`, лимиты — общей ошибкой формы.

const t = ru.app.onboarding.email;
const errors = ru.app.login.email.errors;
const c = ru.app.profile.emailChange;

/** Адрес возврата из формы: пустая строка — нет возврата; проверяет его safeNext. */
const nextField = z.string().max(2000).optional();
/** Формат адреса проверяет модуль (email.ts: та же нормализация, что в identity); здесь — пусто и предел длины. */
const emailField = z.string().trim().min(1, t.errors.required).max(254, errors.invalid);

/**
 * «Получить код» и «Отправить ещё раз»: код на адрес-кандидат (в профиль адрес попадёт только после подтверждения; у
 * кого почта уже подтверждена, прежняя действует, пока новая не подтверждена — identity). Ответ — адрес в том виде, в
 * каком его принял identity (без пробелов, строчными), и код заглушки писем, если он есть. Повтор нажатия гасит форма;
 * повтор запроса в ту же минуту identity отклоняет — второго кода не бывает. Если действующий код выдан на этот же адрес
 * (email_code_already_sent: человек перезагрузил страницу на шаге кода), экран получает `alreadySent: true` и ведёт на шаг
 * кода; если на другой (email_code_too_often) — ошибка у поля адреса. Лимит в час и в сутки — ошибка, как прежде.
 * Адрес уже подтверждён в identity: у человека с подтверждённой почтой это тот же адрес — ошибка у поля; без неё в web
 * (отставшая проекция, другая вкладка) — почта подтверждена, переход туда же, куда после кода.
 */
export const requestEmailCodeAction = action(
  "app.email.requestCode",
  z.strictObject({ email: emailField, next: nextField }),
  async ({ email, next }) => {
    const user = await requireUser("CLIENT", "EXECUTOR");
    const address = email.toLowerCase();
    let sent;
    try {
      sent = await requestEmailCode(user, email);
    } catch (e) {
      if (isEmailCodeAlreadySent(e)) return { email: address, shownCode: null, alreadySent: true };
      if (isCodeTooOften(e)) throw new AppError("RATE_LIMITED", t.errors.otherAddress, { fieldErrors: { email: [t.errors.otherAddress] } });
      throw e;
    }
    if (sent.alreadyVerified) {
      if (user.emailVerified) throw new AppError("VALIDATION", c.sameAddress, { fieldErrors: { email: [c.sameAddress] } });
      redirect(emailDoneHref(safeNext(next), "verified"), RedirectType.replace);
    }
    return { email: address, shownCode: sent.shownCode, alreadySent: false };
  },
);

/**
 * «Подтвердить»: код из письма — только 6 цифр после удаления пробелов и прочего (`digitsOnly`), иначе ошибка у поля без
 * вызова identity (попытка не тратится). `email` — адрес, показанный на шаге кода (скрытое поле формы): identity
 * подтверждает ровно его; код, выданный на другой адрес, — «код устарел». Верный код — почта подтверждена, дальше `next`
 * (проверенный safeNext) или «Контакты» с тостом: какой — по `user.emailVerified` ДО подтверждения (у ссылки «Добавить» и
 * «Изменить» один адрес, по параметру не отличить): не было подтверждённой — «Почта подтверждена», была — «Почта изменена».
 * Повтор того же кода из второй вкладки (код уже погашен, «устарел»): если этот адрес и есть подтверждённая почта — тоже
 * дальше, без тоста (его показала первая вкладка).
 * Все переходы отсюда — replace: экран почты уходит из истории, и «Назад» браузера не открывает его заново («Новая почта»).
 */
export const verifyEmailCodeAction = action(
  "app.email.verifyCode",
  z.strictObject({
    code: z.string().max(20).transform(digitsOnly).pipe(z.string().length(6, errors.codeFormat)),
    email: emailField,
    next: nextField,
  }),
  async ({ code, email, next }) => {
    const user = await requireUser("CLIENT", "EXECUTOR");
    const back = safeNext(next);
    try {
      await verifyEmailCode(user, code, email);
    } catch (e) {
      if (user.emailVerified && isEmailCodeExpired(e) && (await getOwnContacts(user)).email === email.toLowerCase()) redirect(emailDoneHref(back, null), RedirectType.replace);
      throw e;
    }
    redirect(emailDoneHref(back, user.emailVerified ? "changed" : "verified"), RedirectType.replace);
  },
);
