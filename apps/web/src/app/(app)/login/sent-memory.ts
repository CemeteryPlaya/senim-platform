import { RESEND_SECONDS } from "./steps";

// Кому отправлен код — в sessionStorage вкладки, пока код живёт: телефон выгружает вкладку, пока человек читает SMS, и без
// этой памяти он вводил бы номер заново и ждал новый код. Номер — ПДн: ни в адрес, ни в cookie он не попадает, а уход с
// экрана входа его стирает. Самого кода здесь нет никогда. Хранилище недоступно (приватный режим) — вход работает без него.

const KEY = "senim.login-sent";

/** Сколько живёт код из SMS (`otpTTL` в services/identity/internal/otp.go). */
const CODE_LIFE_MS = 5 * 60_000;

export type SentTo = { phone: string; retryAt: number };

export function rememberSent({ phone, retryAt }: SentTo): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ phone, retryAt }));
  } catch {
    // Нет места или хранилище запрещено: после перезагрузки номер вводят заново.
  }
}

/** Кому отправлен ещё живой код; код истёк, памяти нет или она испорчена — `null`. */
export function recallSent(now: number): SentTo | null {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as Partial<SentTo> | null;
    if (typeof saved?.phone !== "string" || typeof saved.retryAt !== "number") return null;
    const age = now - (saved.retryAt - RESEND_SECONDS * 1000);
    return age >= 0 && age < CODE_LIFE_MS ? { phone: saved.phone, retryAt: saved.retryAt } : null;
  } catch {
    return null;
  }
}

export function forgetSent(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Нечего забывать.
  }
}
