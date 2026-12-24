import "server-only";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import type { GuideKey } from "@/modules/guides";
import type { GuideMountProps } from "../../_guides/screen";
import { READINESS_ITEMS, READINESS_MIN_WORKS, READINESS_TOTAL, type MasterReadiness } from "../../_home/master-home";

const t = masterGuides.readiness;

/**
 * Готовность профиля для показа: тексты собраны на сервере, клиентский `ReadinessBlock` их только рисует — словарь
 * подсказок мастера не попадает в JS экрана (спека 2026-12-15, §4.3). Модуль только серверный (`server-only`): клиент
 * берёт отсюда лишь тип (`import type`). Подпись и полоса — из одного расчёта
 * (`masterReadiness`): `label(done, total)` даёт тот же процент, что `percent`.
 */
export type ReadinessView = {
  percent: number;
  /** Выполнено пунктов из `total` — значение полосы. */
  done: number;
  total: number;
  /** «Профиль готов на 60%». */
  label: string;
  /** «Следующий шаг: <действие> — <что это даст>»; `href: null` — без ссылки (совпадает с главным действием экрана). */
  next: { text: string; href: string | null } | null;
};

export function readinessView(r: MasterReadiness): ReadinessView {
  const done = READINESS_ITEMS.filter((item) => r.items[item]).length;
  const item = r.next && t.items[r.next.item];
  // Часть работ уже есть — говорим, сколько осталось: «добавьте 3» звучало бы так, будто их не засчитали.
  const someWorks = r.next?.item === "works" && r.worksLeft < READINESS_MIN_WORKS;
  const action = someWorks ? t.items.works.more(r.worksLeft) : item?.action;
  return {
    percent: r.percent,
    done,
    total: READINESS_TOTAL,
    label: t.label(done, READINESS_TOTAL),
    next: r.next && item ? { text: `${t.nextStep} ${action} — ${item.gain}`, href: r.next.href } : null,
  };
}

/** Отметка «человек видел готовность меньше 100%» (R11): экран просит её в `guideProps({ keep })`. */
export const READINESS_MARK: GuideKey = "progress:profile-partial";

/**
 * Сервер уже подтвердил отметку готовности (`seen` для `ReadinessBlock`, I2 итогового ревью B). Подсказки не прочитались
 * (`null`) — не подтвердил: блок пошлёт отметку, повтор на сервере безопасен.
 */
export function readinessSeen(guides: Pick<GuideMountProps, "marks"> | null): boolean {
  return guides?.marks.includes(READINESS_MARK) ?? false;
}
