"use client";

import { useEffect } from "react";

/**
 * Телефон: поле в несколько строк, получив фокус (Tab, «Далее» клавиатуры), прокручивается к глазам. Однострочные поля
 * браузер прокручивает сам, а у `textarea` показывает только курсор — без запаса на кнопку и вкладки (`scroll-margin` в
 * `tokens.css`), и человек печатал под ними вслепую.
 */
export function RevealField() {
  useEffect(() => {
    const reveal = ({ target }: FocusEvent) => {
      if (target instanceof HTMLTextAreaElement) target.scrollIntoView({ block: "nearest" });
    };
    document.addEventListener("focusin", reveal);
    return () => document.removeEventListener("focusin", reveal);
  }, []);
  return null;
}
