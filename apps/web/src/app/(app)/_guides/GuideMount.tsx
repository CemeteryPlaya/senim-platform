"use client";

import { useEffect, useState, type ComponentType } from "react";
import type { GuideKey, ScenarioId } from "@/modules/guides";
import type { Device } from "@/platform/device";
import { logger } from "@/platform/logger";
import { guidesOff, useGuides } from "./GuideContext";
import { GuideSafe } from "./GuideSafe";
import { closedInTab } from "./memory";
import { pickShow, type GuideRole, type GuideShow, type PendingMilestone } from "./queue";
import type { GuideRuntimeProps } from "./runtime";

export type { PendingMilestone } from "./queue";

/** Пропсы экрана — их собирает `guideProps` (`_guides/screen.ts`) в серверном компоненте экрана. */
export type GuideMountProps = {
  /** Версия — та же, что у остальных компонентов kit на экране. */
  device: Device;
  /** Сценарий экрана; `null` — экран без сценария (например, только знакомство или «Готово»). */
  scenario: ScenarioId | null;
  role: GuideRole;
  /** Отметки человека, нужные этому экрану (`guide:<сценарий>`, `intro:<роль>`, `guides:off`, ключи «Готово»). */
  marks: GuideKey[];
  /** Экран показывает знакомство роли (первая главная роли, R6). */
  intro: boolean;
  /** «Готово», которое этот экран может показать (по журналу денег и сделке, R11). */
  milestones: PendingMilestone[];
};

/**
 * Подсказки экрана (спека 2026-12-15, §4.3): одна строка на экране — `<GuideMount {...props} />`. Компонент лёгкий:
 * регистрирует сценарий экрана в контексте оболочки (лист «Как это работает» знает, что показать), решает по отметкам и
 * памяти вкладки, есть ли что показать (`pickShow`), и только тогда грузит `runtime` (`import()`): слой kit, сценарии и
 * тексты не попадают в JS экрана, где показывать нечего. Без провайдера (роль без подсказок) регистрации нет, показ — как
 * обычно.
 */
export function GuideMount({ device, scenario, role, marks, intro, milestones }: GuideMountProps) {
  const context = useGuides();
  const register = context?.register;
  const unregister = context?.unregister;
  const [token] = useState(() => Symbol("guide-screen"));
  const offFromScreen = marks.includes("guides:off");
  const [shown, setShown] = useState<{ show: GuideShow; Runtime: ComponentType<GuideRuntimeProps> } | null>(null);

  // Регистрация — по своему токену: экран, который пришёл следом, мог уже зарегистрировать свой сценарий.
  useEffect(() => {
    if (!register || !unregister) return;
    register(token, { scenario, role, off: offFromScreen });
    return () => unregister(token);
  }, [register, unregister, token, scenario, role, offFromScreen]);

  // Очередь — один раз за загрузку экрана: не больше одного окна, следующее — при следующем открытии.
  useEffect(() => {
    const show = pickShow({ role, scenario, marks, intro, milestones, off: guidesOff(context, offFromScreen), closed: closedInTab });
    if (!show) return;
    let alive = true;
    import("./runtime").then(
      ({ GuideRuntime }) => {
        if (alive) setShown({ show, Runtime: GuideRuntime });
      },
      (error: unknown) => logger.warn("guides.runtime.load_failed", { error }),
    );
    return () => {
      alive = false;
    };
    // Только при монтировании: решение принимается по отметкам, с которыми пришёл экран, и по памяти вкладки.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!shown) return null;
  const { Runtime, show } = shown;
  // Сбой отрисовки знакомства, «Готово» или сценария — ничего не показано, экран на месте (R8).
  return (
    <GuideSafe where="screen">
      <Runtime device={device} role={role} show={show} />
    </GuideSafe>
  );
}
