"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { WIZARD_SCREENS, type WizardScreen } from "@/modules/requests/client";
import { randomKey } from "../../_shell/client-key";

// Ввод шага мастера в sessionStorage вкладки: «Назад» и перезагрузка не теряют того, что человек ввёл. «Дальше» память не
// стирает: кнопка «назад» браузера открывает прежнюю страницу шага, с ответами до сохранения. Стирают её отправка и удаление
// черновика, а отдельные поля — помощник ИИ, который их переписал. Ключ — `<черновик>:<шаг>`; до черновика — метка мастера из адреса (`?w=new-<время>`): её
// заводит первое открытие мастера без черновика, перезагрузка её сохраняет, а новая заявка получает новую — ввод брошенной
// заявки в неё не подставляется (и стирается). Хранилище может быть недоступно (приватный режим, запрет сайта) — тогда всё
// работает без него.

const PREFIX = "senim.request-wizard";
/** Прежнее место метки (до метки в адресе) — стирается вместе с вводом брошенных заявок. */
const LEGACY_SESSION = `${PREFIX}.session`;
const MARKER = /^new-[a-z0-9]+$/;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Метка мастера для ещё не созданного черновика — из адреса (`w`). Нет её (новая заявка) — заводится новая, записывается в
 * адрес без перехода (`history.replaceState`), а ввод прошлых брошенных заявок этой вкладки стирается.
 */
function wizardMarker(): string {
  if (typeof window === "undefined") return "new";
  const url = new URL(window.location.href);
  const current = url.searchParams.get("w");
  if (current && MARKER.test(current)) return current;
  const marker = `new-${Date.now().toString(36)}`;
  forgetAbandoned();
  url.searchParams.set("w", marker);
  window.history.replaceState(window.history.state, "", url);
  return marker;
}

/** Стереть ввод всех заявок без черновика (метки `new-…`) и прежнюю метку сессии. */
function forgetAbandoned(): void {
  const s = storage();
  try {
    if (!s) return;
    s.removeItem(LEGACY_SESSION);
    for (const key of Object.keys(s)) if (key.startsWith(`${PREFIX}:new`)) s.removeItem(key);
  } catch {
    // Нечего забывать.
  }
}

/** Ключ ввода шага: `<префикс>:<черновик или метка сессии>:<шаг>`. */
export function memoryKey(draftId: string | null, screen: WizardScreen): string {
  return `${PREFIX}:${draftId ?? wizardMarker()}:${screen}`;
}

function read(key: string): unknown {
  try {
    const raw = storage()?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // Нет места или хранилище запрещено: ввод просто не переживёт «Назад».
  }
}

const unsavedPlace = (draftId: string, screen: WizardScreen) => `${PREFIX}:${draftId}:${screen}:unsaved`;

/** Метка «человек изменил шаг, а сохранить не успел». До черновика не нужна: открывается всё равно первый шаг. */
export function setUnsaved(draftId: string | null, screen: WizardScreen, unsaved: boolean): void {
  if (draftId === null) return;
  const place = unsavedPlace(draftId, screen);
  if (unsaved) return write(place, true);
  try {
    storage()?.removeItem(place);
  } catch {
    // Нечего снимать.
  }
}

/** Первый недописанный шаг раньше открытого (`before` — его номер) или `null`. */
export function unsavedStep(draftId: string | null, before: number): WizardScreen | null {
  if (draftId === null) return null;
  return WIZARD_SCREENS.slice(0, before).find((screen) => read(unsavedPlace(draftId, screen)) === true) ?? null;
}

/** Забыть ввод одного шага: помощник ИИ переписал его поля. */
export function forgetStep(draftId: string | null, screen: WizardScreen): void {
  setUnsaved(draftId, screen, false);
  try {
    storage()?.removeItem(memoryKey(draftId, screen));
  } catch {
    // Нечего забывать.
  }
}

/** Забыть описание на шаге «Комната» (его переписал помощник ИИ); файлы и отметка о контактах остаются. */
export function forgetRoomDescription(draftId: string): void {
  const key = memoryKey(draftId, "room");
  const saved = read(key);
  if (typeof saved !== "object" || saved === null) return;
  write(key, { ...saved, description: undefined });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const keyPlace = () => `${PREFIX}:${wizardMarker()}:key`;

/** Ключ повтора, который помнит вкладка; ещё нет — заводится. Хранилища нет — `null`. */
function storedKey(place: string): string | null {
  try {
    const s = storage();
    if (!s) return null;
    const saved = s.getItem(place);
    if (saved && UUID.test(saved)) return saved;
    const key = randomKey();
    s.setItem(place, key);
    return key;
  } catch {
    return null;
  }
}

function forgetKey(place: string): void {
  try {
    storage()?.removeItem(place);
  } catch {
    // Нечего забывать.
  }
}

/**
 * Ключ первого шага: один на метку мастера, при любом вводе. По тому же ключу сервер сохраняет изменённый шаг в тот же
 * черновик — «назад» браузера и повтор не заводят второй.
 */
export const wizardKey = (): string | null => storedKey(keyPlace());
/** Черновик этого ключа уже отправлен или удалён: следующая попытка заведёт новый. */
export const forgetWizardKey = (): void => forgetKey(keyPlace());

const repeatPlace = (requestId: string) => `${PREFIX}:repeat:${requestId}`;
/** Ключ «Отправить заново» отменённой заявки: вернулся на карточку и нажал снова — тот же черновик. */
export const repeatKey = (requestId: string): string | null => storedKey(repeatPlace(requestId));
/** Черновик этого ключа уже отправлен или удалён: следующая попытка заведёт новый. */
export const forgetRepeatKey = (requestId: string): void => forgetKey(repeatPlace(requestId));

/** Забыть всё о черновике (отправлен или удалён): ввод его шагов и ввод первого шага с ключом под меткой `new-…`. */
export function forgetDraft(draftId: string): void {
  forgetAbandoned();
  const s = storage();
  try {
    if (!s) return;
    const own = `${PREFIX}:${draftId}:`;
    for (const key of Object.keys(s)) if (key.startsWith(own)) s.removeItem(key);
  } catch {
    // Нечего забывать.
  }
}

/** Проверка элемента списка по ключу значения. */
export type ItemGuards<T> = Partial<Record<keyof T, (item: unknown) => boolean>>;

/**
 * Сохранённое значение поверх начального: только известные ключи и того же типа (чужое и испорченное отбрасывается). Список —
 * только из элементов, прошедших проверку `items`; проверки нет — список не принимается.
 */
export function mergeSaved<T extends Record<string, unknown>>(initial: T, saved: unknown, items: ItemGuards<T> = {}): T {
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return initial;
  const out: Record<string, unknown> = { ...initial };
  for (const [key, value] of Object.entries(saved)) {
    if (!(key in initial)) continue;
    const base = initial[key];
    if (Array.isArray(base)) {
      const own = items[key];
      if (own && Array.isArray(value)) out[key] = value.filter(own);
      continue;
    }
    // null и объект взаимозаменяемы (точка адреса: есть или нет); остальное — того же типа.
    const objectOrNull = (v: unknown) => v === null || (typeof v === "object" && !Array.isArray(v));
    if (objectOrNull(base) ? objectOrNull(value) : typeof base === typeof value) out[key] = value;
  }
  return out as T;
}

/**
 * Восстановление шага: сохранённое поверх нынешнего, но простое значение, изменённое до восстановления (список или дата,
 * выбранные до гидратации), важнее сохранённого. Вложенное (тип мебели, материалы) — из сохранённого.
 */
export function restoreSaved<T extends Record<string, unknown>>(initial: T, current: T, saved: unknown, items: ItemGuards<T> = {}): T {
  const changed = Object.entries(current).filter(([key, value]) => (typeof value === "string" || typeof value === "boolean") && value !== initial[key]);
  return { ...mergeSaved(current, saved, items), ...Object.fromEntries(changed) };
}

/**
 * Состояние шага, которое переживает «Назад» и перезагрузку: после открытия шага (в браузере, не на сервере — иначе
 * разметка разошлась бы при гидратации) подставляется сохранённое, каждое изменение пишется в sessionStorage. `items` — проверки элементов списков (постоянный объект);
 * третьим отдаётся, подставлено ли сохранённое. Изменение человека помечает шаг несохранённым (`setUnsaved`), восстановление — нет.
 */
export function useStepMemory<T extends Record<string, unknown>>(
  draftId: string | null,
  screen: WizardScreen,
  initial: T,
  items?: ItemGuards<T>,
): [T, Dispatch<SetStateAction<T>>, boolean] {
  const [start] = useState(initial);
  const [value, setValue] = useState(start);
  const [restored, setRestored] = useState(false);
  const key = useRef<string | null>(null);
  useEffect(() => {
    key.current = memoryKey(draftId, screen);
    const saved = read(key.current);
    // Восстановление после монтирования: на сервере sessionStorage нет.
    if (saved === null) return;
    setValue((current) => restoreSaved(start, current, saved, items));
    setRestored(true);
  }, [draftId, screen, start, items]);
  useEffect(() => {
    // Начальное значение не пишется: оно затёрло бы сохранённое до восстановления, а позже — свежие ответы сервера.
    if (value !== start && key.current) write(key.current, value);
  }, [value, start]);
  const change = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      setUnsaved(draftId, screen, true);
      setValue(next);
    },
    [draftId, screen],
  );
  return [value, change, restored];
}
