import { ru } from "@/i18n/ru";
import { to } from "../../_shell/paths";

const t = ru.app.operator.home;

/** Числа очередей для главной оператора; `kyc` и `revocations` — `null`, когда identity не ответил. */
export type QueueCounts = {
  money: number;
  /** Операции, отклонённые банком: ждут повтора. */
  failed: number;
  registrations: number;
  openDisputes: number;
  kyc: number | null;
  /** Отзывы согласий: сколько ждут ответа и у скольких срок ответа уже истёк. */
  revocations: { count: number; overdue: number } | null;
  stale: number;
};

export type OperatorHomeView = {
  /** Что требует внимания: только непустые очереди, по порядку срочности (деньги — первыми). */
  todo: { href: string; text: string }[];
};

/**
 * Вид главной оператора из чисел очередей (чистая функция). Порядок «что требует внимания» — как в v1: деньги в банке,
 * отклонённые банком операции, регистрации, открытые споры, документы мастеров, отзывы согласий, заявки без откликов. Пустые очереди не показываются; отдельной сводки
 * числами нет — она повторяла этот же список. Очередь без ответа identity — строка «нет связи» на своём месте: неизвестно, есть ли там работа, но оператор видит, что число не получено.
 */
export function operatorHome(counts: QueueCounts): OperatorHomeView {
  const kyc = counts.kyc === null ? { count: 1, text: () => t.kycUnavailable } : { count: counts.kyc, text: t.kyc };
  const { revocations } = counts;
  const consents = revocations === null ? { count: 1, text: () => t.revocationsUnavailable } : { count: revocations.count, text: (n: number) => t.revocations(n, revocations.overdue) };
  const todo = [
    { count: counts.money, href: to("/operator/money"), text: t.money },
    { count: counts.failed, href: to("/operator/money#failed"), text: t.failed },
    { count: counts.registrations, href: to("/operator/executors"), text: t.registrations },
    { count: counts.openDisputes, href: to("/operator/disputes"), text: t.disputes },
    { ...kyc, href: to("/operator/kyc") },
    { ...consents, href: to("/operator/consents") },
    { count: counts.stale, href: to("/operator/requests"), text: t.stale },
  ]
    .filter((item) => item.count > 0)
    .map((item) => ({ href: item.href, text: item.text(item.count) }));
  return { todo };
}
