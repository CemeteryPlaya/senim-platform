"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { ScenarioId } from "@/modules/guides";
import type { Device } from "@/platform/device";
import type { GuideRole } from "./queue";

/**
 * Лёгкий контекст подсказок в оболочке (спека 2026-12-15, §4.3): роль, версия, сценарий текущего экрана и выбор
 * «Не показывать подсказки» в этой вкладке. Отдельного запроса в layout нет: сценарий и отметку `guides:off`
 * регистрирует `GuideMount` экрана, лист «Как это работает» читает их отсюда. Ни текстов, ни слоя подсказок здесь нет —
 * оболочка не тянет их в общий чанк.
 */

/** Что знает экран: его сценарий (`null` — экран без сценария) и отметку «Не показывать подсказки». */
export type GuideScreen = { scenario: ScenarioId | null; off: boolean };

export type GuideContextValue = {
  role: GuideRole;
  device: Device;
  /** Экран с `GuideMount`; `null` — экран без подсказок (лист спросит `guides:off` у сервера). */
  screen: GuideScreen | null;
  /** Экран зарегистрировал свой сценарий; `token` — его метка (снимает только он). */
  register: (token: symbol, screen: GuideScreen) => void;
  /** Экран ушёл: регистрация снимается, только если она его (новый экран мог уже зарегистрировать свой). */
  unregister: (token: symbol) => void;
  /** Выбор в листе в этой вкладке: `true` — «Не показывать», `false` — «Показывать снова», `null` — не менялся. */
  offChoice: boolean | null;
  setOffChoice: (off: boolean) => void;
};

const GuideContext = createContext<GuideContextValue | null>(null);

/** Подсказки роли: оболочка ставит провайдер только покупателю и мастеру и не на шагах анкеты (R5, §4.4). */
export function GuideProvider({ role, device, children }: { role: GuideRole; device: Device; children: ReactNode }) {
  const [current, setCurrent] = useState<{ token: symbol; screen: GuideScreen } | null>(null);
  const [offChoice, setOffChoice] = useState<boolean | null>(null);
  // Постоянные функции: экран регистрируется в эффекте, и новая ссылка на них зациклила бы регистрацию.
  const register = useCallback((token: symbol, screen: GuideScreen) => setCurrent({ token, screen }), []);
  const unregister = useCallback((token: symbol) => setCurrent((was) => (was?.token === token ? null : was)), []);
  const value = useMemo<GuideContextValue>(
    () => ({ role, device, screen: current?.screen ?? null, register, unregister, offChoice, setOffChoice }),
    [role, device, current, register, unregister, offChoice],
  );
  return <GuideContext.Provider value={value}>{children}</GuideContext.Provider>;
}

/** Контекст подсказок; `null` — подсказок у этой роли нет (гость, оператор, шаги анкеты). */
export function useGuides(): GuideContextValue | null {
  return useContext(GuideContext);
}

/** «Не показывать подсказки» сейчас: выбор в листе в этой вкладке важнее отметки, с которой пришёл экран. */
export function guidesOff(context: Pick<GuideContextValue, "offChoice"> | null, fromScreen: boolean): boolean {
  return context?.offChoice ?? fromScreen;
}
