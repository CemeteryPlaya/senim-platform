import "server-only";
import { buyerGuides } from "@/i18n/ru/app/buyer-guides";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import { acceptedDeals, dealsPastStart } from "@/modules/deal-core";
import type { GuideState } from "@/modules/guides";
import type { CurrentUser } from "@/modules/identity";
import { settledMoneyEvents } from "@/modules/payments";
import type { GuideRole, PendingMilestone } from "./queue";

export type MilestoneOptions = {
  role: GuideRole;
  /** Экран сделки: «Готово» только по этой сделке. */
  dealId?: string;
  /** Мастер: готовность профиля 100% (её считает экран). Остальным не нужна. */
  profileReady?: boolean;
};

/**
 * «Готово», которое экран может показать (спека 2026-12-15, §4.5, R11). Передаётся в `guideProps({ milestones })` и
 * получает уже прочитанные отметки — повторно их не читает.
 *
 * - Нет ни одной отметки (`firstAt === null`) или «Не показывать подсказки» — `[]` без чтений.
 * - Только события строго после первой отметки человека. Время — из журнала денег (`settledAt` проведённой операции) и
 *   `Deal.acceptedAt`; статус сделки не читается.
 * - Покупатель: `paid:<сделка>` — HOLD без REFUND по этой сделке (возврат в любое время), пока мастер не начал и спора нет
 *   (`dealsPastStart`: дальше «Мастер начнёт работу» — неправда), и без приёмки (по принятой сделке — только `accepted`);
 *   `accepted:<сделка>`.
 * - Мастер: `first-payout:<сделка>` — самая первая за всё время SPLIT_MASTER мастера, если она позже первой отметки и
 *   ни одной отметки `milestone:first-payout:*` ещё нет. Первая оплата раньше первой отметки — «Первая оплата за работу»
 *   не показывается никогда. С `dealId` — только если первая оплата была по этой сделке.
 *   `profile-ready` — профиль готов, человек раньше видел готовность меньше 100% (`progress:profile-partial`).
 * - Ключ, который уже стоит в отметках, не возвращается. Порядок — по времени события.
 */
export async function pendingMilestones(user: CurrentUser, state: GuideState, opts: MilestoneOptions): Promise<PendingMilestone[]> {
  const since = state.firstAt;
  if (since === null || state.marks.has("guides:off")) return [];
  const list = opts.role === "CLIENT" ? await buyerMilestones(user, since, opts.dealId) : await masterMilestones(user, state, since, opts);
  return list.filter((m) => !state.marks.has(m.key));
}

type Timed = PendingMilestone & { at: Date };

async function buyerMilestones(user: CurrentUser, since: Date, dealId: string | undefined): Promise<PendingMilestone[]> {
  const party = { clientId: user.id };
  const scope = dealId === undefined ? {} : { dealId };
  const [holds, accepted] = await Promise.all([
    settledMoneyEvents(party, { since, types: ["HOLD"], ...scope }),
    acceptedDeals(party, { since, ...scope }),
  ]);
  // Возврат — за всё время: деньги вернулись, «Деньги в банке под защитой» стало бы неправдой.
  const [refunds, past] =
    holds.length === 0
      ? [[], []]
      : await Promise.all([settledMoneyEvents(party, { since: null, types: ["REFUND"], ...scope }), dealsPastStart(holds.map((e) => e.dealId))]);
  // Принятая сделка: работа сдана, оплата ушла мастеру — «Деньги в банке под защитой» по ней тоже неправда. Приёмка
  // всегда позже оплаты, а оплата здесь — позже `since`, поэтому список `accepted` полный, лишнего чтения не нужно.
  const done = new Set([...refunds.map((e) => e.dealId), ...past, ...accepted.map((d) => d.id)]);
  const t = buyerGuides.milestones;
  const timed: Timed[] = [
    ...holds.filter((e) => !done.has(e.dealId)).map((e): Timed => ({ key: `milestone:paid:${e.dealId}`, ...t.paid, at: e.settledAt })),
    ...accepted.map((d): Timed => ({ key: `milestone:accepted:${d.id}`, ...t.accepted, at: d.acceptedAt })),
  ];
  // Сортировка устойчивая: при равном времени оплата раньше приёмки.
  return timed.sort((a, b) => a.at.getTime() - b.at.getTime()).map(({ key, title, next }) => ({ key, title, next }));
}

async function masterMilestones(user: CurrentUser, state: GuideState, since: Date, opts: MilestoneOptions): Promise<PendingMilestone[]> {
  const t = masterGuides.milestones;
  const list: PendingMilestone[] = [];
  const paidBefore = [...state.marks].some((key) => key.startsWith("milestone:first-payout:"));
  if (user.executor && !paidBefore) {
    const [first] = await settledMoneyEvents({ executorId: user.executor.id }, { since: null, types: ["SPLIT_MASTER"], limit: 1 });
    if (first && first.settledAt > since && (opts.dealId === undefined || first.dealId === opts.dealId)) {
      list.push({ key: `milestone:first-payout:${first.dealId}`, ...t.firstPayout });
    }
  }
  if (opts.profileReady === true && state.marks.has("progress:profile-partial")) {
    list.push({ key: "milestone:profile-ready", ...t.profileReady });
  }
  return list;
}
