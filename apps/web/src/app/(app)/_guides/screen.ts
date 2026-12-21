import "server-only";
import { guideState, type GuideKey, type GuideState, type ScenarioId } from "@/modules/guides";
import type { CurrentUser } from "@/modules/identity";
import type { Device } from "@/platform/device";
import { logger } from "@/platform/logger";
import type { GuideMountProps } from "./GuideMount";
import type { PendingMilestone } from "./queue";

export type { GuideMountProps } from "./GuideMount";

export type GuideScreenOptions = {
  /** Версия — та же, что экран передаёт остальным компонентам kit (`getDevice()`). */
  device: Device;
  scenario: ScenarioId | null;
  /** Экран — первая главная роли: показывает знакомство (R6). По умолчанию нет. */
  intro?: boolean;
  /** «Готово» экрана по уже прочитанным отметкам (B4: `pendingMilestones`); отметки повторно не читаются. */
  milestones?: (state: GuideState) => Promise<PendingMilestone[]>;
  /** Ключи, нужные экрану сверх подсказок (готовность профиля мастера: `progress:profile-partial`), — в `marks`, если стоят. */
  keep?: GuideKey[];
};

/**
 * Пропсы `GuideMount` для экрана (спека 2026-12-15, §4.3): одно чтение отметок (`guideState`) в серверном компоненте
 * экрана. В `marks` уходят только ключи, нужные экрану: `guide:<сценарий>`, `intro:<роль>` (если экран показывает
 * знакомство), `guides:off`, ключи «Готово» экрана и `keep` — остальное в RSC-поток не попадает.
 *
 * `null` — подсказок нет: роль не покупатель и не мастер (R5) или отметки не прочитались (сбой — в `logger.warn`, экран
 * рисуется как обычно). Сбой «Готово» — тоже `logger.warn`, но подсказки экрана остаются, «Готово» в этот раз нет.
 */
export async function guideProps(user: CurrentUser, opts: GuideScreenOptions): Promise<GuideMountProps | null> {
  const role = user.role;
  if (role !== "CLIENT" && role !== "EXECUTOR") return null;
  let state: GuideState;
  try {
    state = await guideState(user.id);
  } catch (error) {
    logger.warn("guides.state.failed", { error });
    return null;
  }
  let milestones: PendingMilestone[] = [];
  if (opts.milestones) {
    try {
      milestones = await opts.milestones(state);
    } catch (error) {
      logger.warn("guides.milestones.failed", { error });
    }
  }
  const intro = opts.intro ?? false;
  const wanted = new Set<GuideKey>(["guides:off", ...milestones.map((m) => m.key), ...(opts.keep ?? [])]);
  if (opts.scenario) wanted.add(`guide:${opts.scenario}`);
  if (intro) wanted.add(`intro:${role}`);
  const marks = [...state.marks].filter((key) => wanted.has(key));
  return { device: opts.device, scenario: opts.scenario, role, marks, intro, milestones };
}
