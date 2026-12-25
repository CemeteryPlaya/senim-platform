import type { AnswerField, Answers } from "./schema";
import { draftOf } from "./steps";

// Хранилище вкладки (sessionStorage): анкета без номеров (свой ИИН, БИН, ИИН директора) переживает перезагрузку, уход на
// экран почты и вход заново посреди отправки; недоступно — работа без него.

/** Ключ черновика: свой у каждого пользователя. */
export const draftKey = (userId: string): string => `senim.master-register:${userId}`;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readSaved(key: string): unknown {
  try {
    const raw = storage()?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

export function writeSaved(key: string, answers: Answers, typed: readonly AnswerField[]): void {
  try {
    storage()?.setItem(key, JSON.stringify(draftOf(answers, typed)));
  } catch {
    // Нет места или хранилище запрещено: введённое просто не переживёт перезагрузку.
  }
}

export function forgetSaved(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // Нечего забывать.
  }
}
