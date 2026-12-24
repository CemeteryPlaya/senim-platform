import { to } from "../_shell/paths";

/** Роль, с которой гость идёт на вход: параметр адреса `role` (ссылки главной и «О сервисе»). */
export type LoginRole = "client" | "executor";
export const LOGIN_ROLES = ["client", "executor"] as const satisfies readonly LoginRole[];

/** Шаги экрана входа: выбор, номер, код. Шаг живёт в адресе (`?step=phone`), номер телефона — нет (это ПДн). */
export type LoginStep = "role" | "phone" | "code";

/**
 * Через сколько секунд identity примет новый запрос кода на тот же номер (`phoneCooldown` в
 * services/identity/internal/otp.go; текст отказа otp_too_often — «через минуту»).
 */
export const RESEND_SECONDS = 60;

export function parseLoginRole(value: unknown): LoginRole | null {
  return value === "client" || value === "executor" ? value : null;
}

/**
 * Какая карточка первого шага выбрана при открытии: роль из адреса (ссылка главной «Я мастер»), иначе прошлый выбор из
 * cookie, иначе «Я покупатель». Выбор есть всегда — «Продолжить» без выбора невозможна (схема действия всё равно проверяет).
 */
export function preselectedRole(param: unknown, remembered: "CLIENT" | "EXECUTOR" | null): LoginRole {
  return parseLoginRole(param) ?? (remembered === "EXECUTOR" ? "executor" : "client");
}

/** Неизвестный или пустой шаг — первый. */
export function parseLoginStep(value: unknown): LoginStep {
  return value === "phone" || value === "code" ? value : "role";
}

/** Новая заявка покупателя: сюда после входа возвращает «Заказать мебель». */
const ORDER = to("/requests/new");

/**
 * Адрес входа с ролью (ссылки главной и «О сервисе»); параметры собираются здесь, а не строкой в разметке. Покупатель
 * пришёл заказать — после входа он сразу на заявке, а не снова на главной.
 */
export function loginHref(role: LoginRole): string {
  return `${to("/login")}?${new URLSearchParams({ role, ...(role === "client" ? { next: ORDER } : {}) }).toString()}`;
}

/**
 * Возврат после выбора роли: выбравшего «Я мастер» новая заявка покупателя не ждёт — его ведёт дом мастера. Прочие адреса
 * (сделка или заявка из уведомления, анкета мастера) сохраняются. `next` уже проверен (safeNext).
 */
export function nextForRole(role: LoginRole, next: string | null): string | null {
  return role === "executor" && next?.split(/[?#]/, 1)[0] === ORDER ? null : next;
}

/** Адрес шага входа с возвратом: `/login?step=phone&next=%2Fdeals%2F1`. `next` уже проверен (safeNext). */
export function loginStepHref(step: LoginStep, next: string | null): string {
  const params = new URLSearchParams();
  if (step !== "role") params.set("step", step);
  if (next) params.set("next", next);
  const query = params.toString();
  return query ? `${to("/login")}?${query}` : to("/login");
}
