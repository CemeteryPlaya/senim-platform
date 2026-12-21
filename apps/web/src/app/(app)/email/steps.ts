import { to } from "../_shell/paths";

/** Шаги экрана почты: адрес, затем код из письма. Шаг живёт в адресе (`?step=code`), сам адрес почты — нет (это ПДн). */
export type EmailStep = "address" | "code";

/**
 * Через сколько секунд identity примет новый запрос кода (лимит «раз в минуту» в services/identity/internal/email.go;
 * текст отказа email_code_too_often — «через минуту»).
 */
export const EMAIL_RESEND_SECONDS = 60;

/** «Контакты» профиля — возврат с экрана почты по умолчанию («Назад» и после подтверждения). */
export const CONTACTS_HREF = to("/profile/contacts");

/** Неизвестный или пустой шаг — первый (адрес). */
export function parseEmailStep(value: unknown): EmailStep {
  return value === "code" ? "code" : "address";
}

/** Адрес шага почты с возвратом: `/email?step=code&next=%2Fdeals%2F1`. `next` уже проверен (safeNext). */
export function emailStepHref(step: EmailStep, next: string | null): string {
  const params = new URLSearchParams();
  if (step !== "address") params.set("step", step);
  if (next) params.set("next", next);
  const query = params.toString();
  return query ? `${to("/email")}?${query}` : to("/email");
}

/** Тост «Контактов» после подтверждения: почта подтверждена впервые или изменена (экран читает `?email=`). */
export type EmailToast = "verified" | "changed";

/**
 * Куда после подтверждения почты: `next` (уже проверен safeNext) как есть, без него — «Контакты» профиля с признаком тоста
 * (`?email=verified` / `?email=changed`); `toast = null` — без тоста.
 */
export function emailDoneHref(next: string | null, toast: EmailToast | null): string {
  if (next) return next;
  return toast ? `${CONTACTS_HREF}?${new URLSearchParams({ email: toast })}` : CONTACTS_HREF;
}
