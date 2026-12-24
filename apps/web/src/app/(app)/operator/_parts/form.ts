"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { ActionResult } from "@/platform/action";
import { MFA_CODE_FIELD, useActionForm, type ActionForm, type UseActionFormOptions } from "../../_shell/form";
import { verifySecondFactorAction } from "../mfa/actions";

/**
 * Форма оператора v2: `useActionForm` с протоколом второго фактора. Действие с деньгами (подтверждение, отказ и повтор
 * операции банка, решение спора) отвечает MFA_REQUIRED, если код из приложения вводили давно, — форма показывает поле кода
 * (`SecondFactorField`), следующая отправка проверяет код (`verifySecondFactorAction`) и повторяет действие. Остальное —
 * как у `useActionForm` (ошибки у полей, «сессия истекла» — на вход с возвратом, двойная отправка гасится).
 */
export function useOperatorForm<I, T>(
  action: (input: I) => Promise<ActionResult<T>>,
  options: Omit<UseActionFormOptions<I, T>, "verifyCode"> = {},
): ActionForm {
  return useActionForm(action, { ...options, verifyCode: verifySecondFactorAction });
}

/**
 * Куда окно подтверждения возвращает фокус (`returnFocusTo`): код просят, пока окно ещё открыто, и при закрытии оно увело бы
 * фокус из появившегося поля кода обратно на кнопку. Кода не просят — пусто, и окно возвращает фокус само.
 */
export function useCodeFocus(formRef: RefObject<HTMLFormElement | null>, form: Pick<ActionForm, "needsCode">): RefObject<HTMLElement | null> {
  const code = useRef<HTMLElement | null>(null);
  const { needsCode } = form;
  useEffect(() => {
    code.current = needsCode ? (formRef.current?.querySelector<HTMLElement>(`[name="${MFA_CODE_FIELD}"]`) ?? null) : null;
  }, [formRef, needsCode]);
  return code;
}
