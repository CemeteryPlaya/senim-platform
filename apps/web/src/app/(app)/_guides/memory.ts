import type { GuideKey } from "@/modules/guides";

/**
 * Память вкладки (спека 2026-12-15, §4.3): что человек закрыл в этой вкладке. Клиентская память важнее пропа экрана:
 * «Назад» из кэша роутера рисует экран со старыми отметками, а `router.refresh()` после отметки не вызывается. Хранится
 * в модульном `Set` и в `sessionStorage` (переживает перезагрузку вкладки, новая вкладка берёт отметки с сервера).
 * Хранилище недоступно (запрещено, переполнено) — работает память модуля, ошибок наружу нет.
 *
 * Память — одного человека (I1 ревью B3): выход — server action без перезагрузки, и модуль, и `sessionStorage` его
 * переживают. Оболочка (`GuideProvider`) называет владельца (`bindTabMemory`) до того, как экран спросит память; чужая
 * память очищается, своя остаётся. Запись без владельца (до этой правки) — чужая.
 */

export const CLOSED_KEY = "senim:guides-closed";
/** Чья память в `sessionStorage` (id пользователя). */
export const OWNER_KEY = "senim:guides-owner";

/**
 * Похоже на ключ отметки. Полную схему (`isGuideKey`, zod) клиент не тянет: строка из памяти только сравнивается с
 * ключами экрана, лишняя строка ничего не скрывает.
 */
const LOOKS_LIKE_KEY = /^(?:intro|guide|milestone|progress|guides):[A-Za-z0-9:-]{1,58}$/;
const isStoredKey = (value: unknown): value is GuideKey => typeof value === "string" && LOOKS_LIKE_KEY.test(value);

let closed: Set<GuideKey> | null = null;
/** Владелец памяти модуля; `null` — ещё не назван (до первой оболочки с подсказками). */
let owner: string | null = null;

/** Закрытое из `sessionStorage`; строки вне перечня ключей и сбой чтения пропускаются. */
function load(): Set<GuideKey> {
  const set = new Set<GuideKey>();
  try {
    const raw: unknown = JSON.parse(window.sessionStorage.getItem(CLOSED_KEY) ?? "[]");
    if (Array.isArray(raw)) for (const item of raw) if (isStoredKey(item)) set.add(item);
  } catch {
    // Хранилище недоступно или испорчено: начинаем с пустой памяти.
  }
  return set;
}

function memory(): Set<GuideKey> {
  closed ??= load();
  return closed;
}

/** Закрыт ли ключ в этой вкладке. */
export function closedInTab(key: GuideKey): boolean {
  return memory().has(key);
}

/** Запомнить, что ключ закрыт в этой вкладке. Повтор безопасен. */
export function closeInTab(key: GuideKey): void {
  const set = memory();
  if (set.has(key)) return;
  set.add(key);
  try {
    window.sessionStorage.setItem(CLOSED_KEY, JSON.stringify([...set]));
  } catch {
    // Не записалось — помнит модуль до перезагрузки.
  }
}

/** Владелец, записанный во вкладке; сбой чтения — `null` (память считается чужой). */
function storedOwner(): string | null {
  try {
    return window.sessionStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

/**
 * Память вкладки — человека `userId`. Тот же человек — память остаётся (и после перезагрузки вкладки); другой (или запись
 * без владельца) — закрытое прежним стирается из модуля и `sessionStorage`. Повтор безопасен. На сервере — ничего.
 */
export function bindTabMemory(userId: string): void {
  if (typeof window === "undefined") return;
  if (owner === userId) return;
  const mine = owner === null && storedOwner() === userId;
  owner = userId;
  if (mine) return;
  closed = new Set();
  try {
    window.sessionStorage.setItem(CLOSED_KEY, "[]");
    window.sessionStorage.setItem(OWNER_KEY, userId);
  } catch {
    // Не записалось — чужая память всё равно стёрта в модуле; после перезагрузки владелец не совпадёт и сотрёт снова.
  }
}
