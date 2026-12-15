import type { GuideKey } from "@/modules/guides";

/**
 * Память вкладки (спека 2026-12-15, §4.3): что человек закрыл в этой вкладке. Клиентская память важнее пропа экрана:
 * «Назад» из кэша роутера рисует экран со старыми отметками, а `router.refresh()` после отметки не вызывается. Хранится
 * в модульном `Set` и в `sessionStorage` (переживает перезагрузку вкладки, новая вкладка берёт отметки с сервера).
 * Хранилище недоступно (запрещено, переполнено) — работает память модуля, ошибок наружу нет.
 */

export const CLOSED_KEY = "senim:guides-closed";

/**
 * Похоже на ключ отметки. Полную схему (`isGuideKey`, zod) клиент не тянет: строка из памяти только сравнивается с
 * ключами экрана, лишняя строка ничего не скрывает.
 */
const LOOKS_LIKE_KEY = /^(?:intro|guide|milestone|progress|guides):[A-Za-z0-9:-]{1,58}$/;
const isStoredKey = (value: unknown): value is GuideKey => typeof value === "string" && LOOKS_LIKE_KEY.test(value);

let closed: Set<GuideKey> | null = null;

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
