"use client";

import { Component, type ReactNode } from "react";
import { logger } from "@/platform/logger";

type GuideSafeProps = {
  /** Где стоит граница — для журнала: `screen` (показ экрана), `launch` (запуск из листа), `sheet` (лист). */
  where: "screen" | "launch" | "sheet";
  /** Смена значения снимает прежний сбой: новый показ рисуется заново. */
  resetKey?: unknown;
  /** Сбой пойман (после записи в журнал). */
  onError?: () => void;
  children: ReactNode;
};

type GuideSafeState = { failed: boolean; resetKey: unknown };

/**
 * Граница ошибок подсказок (спека 2026-12-15, R8; I1 итогового ревью B): сбой отрисовки знакомства, «Готово», сценария
 * или листа «Как это работает» не доходит до `error.tsx` экрана. Вместо упавшего — ничего, ошибка — в `logger.error`,
 * отметки нет (её ставят только «Понятно», «Пропустить» и закрытие окна). `Guide` в kit держит свою границу и снимает
 * `inert`; эта стоит снаружи и ловит то, что вокруг него.
 */
export class GuideSafe extends Component<GuideSafeProps, GuideSafeState> {
  state: GuideSafeState = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<GuideSafeState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: GuideSafeProps, state: GuideSafeState): Partial<GuideSafeState> | null {
    return Object.is(props.resetKey, state.resetKey) ? null : { failed: false, resetKey: props.resetKey };
  }

  componentDidCatch(error: unknown) {
    logger.error("guides.render.failed", { where: this.props.where, error });
    try {
      this.props.onError?.();
    } catch (callbackError) {
      logger.error("guides.render.on_error_failed", { where: this.props.where, error: callbackError });
    }
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
