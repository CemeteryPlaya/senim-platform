import type { Role } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { formatShortDate } from "@/features/format/format";
import type { BuyerHistory, BuyerHistoryState } from "@/modules/requests";
import type { StatusTone } from "@/kit";
import { formatPhone, isStaffRole, isWorkingMaster, nameOf, switchTargets, type CurrentUser } from "@/modules/identity";
import { masterStatusOf, switchRoleTo } from "../../_shell/auth";
import { to } from "../../_shell/paths";

const t = ru.app.profile;
const m = ru.app.masterProfile.rows;

/** Строка раздела: подпись и адрес v2; `guide` — цель подсказки экрана на строке. */
export type ProfileLink = { label: string; href: string; guide?: string };

/** Строка истории: заголовок, статус с тоном (только у законченных; у идущего — `null`), мастер, цена (тиыны), дата и адрес v2. */
export type HistoryRowModel = {
  id: string;
  title: string;
  href: string;
  status: { text: string; tone: StatusTone } | null;
  executorLabel: string | null;
  priceTiyn: bigint | null;
  date: string;
};

export type HistoryModel = {
  stats: { label: string; value: number }[];
  rows: HistoryRowModel[];
};

/**
 * Плашка истории — только у законченных: «Завершено», «Отменено», «Заказ не выполнен». Идущий заказ без пометки: жёлтый
 * значит «нужно ваше действие» (rules.md), а здесь заказ просто идёт.
 */
const TONES: Record<Exclude<BuyerHistoryState, "progress">, StatusTone> = { success: "accent", failed: "danger", cancelled: "neutral" };

/** Сводка и строки истории покупателя: порядок строк — как отдал модуль. Чистая функция. */
export function historyModel(history: BuyerHistory): HistoryModel {
  const h = t.history;
  return {
    stats: [
      { label: h.stats.orders(history.counts.orders), value: history.counts.orders },
      { label: h.stats.deals(history.counts.deals), value: history.counts.deals },
      { label: h.stats.successful, value: history.counts.successful },
    ],
    rows: history.rows.map((r) => ({
      id: r.requestId,
      title: r.title,
      href: r.href,
      status: r.state === "progress" ? null : { text: h.status[r.state], tone: TONES[r.state] },
      executorLabel: r.executorLabel,
      priceTiyn: r.priceTiyn,
      date: ru.app.requests.list.sentOn(formatShortDate(r.at)),
    })),
  };
}

export type ProfileModel = {
  name: string;
  phone: string;
  /** «Вы сейчас — …» — только когда есть переключение роли; переключать нечего — строки нет. */
  roleLine: string | null;
  /** Разделы мастера (компания, документы, счёт, портфолио, финансы): только у активной роли «мастер»; у остальных пусто. */
  work: ProfileLink[];
  /**
   * Разделы-ссылки. Контакты и «Мои данные» — только у сторон сделки (покупатель, мастер); «Помощь» — не у сотрудников
   * площадки (её ответы — для покупателя и мастера, а у оператора раздел вёл бы в заглушку v1).
   */
  sections: ProfileLink[];
  /** Смена роли: другая роль, если человеку есть зачем в неё переходить, и, если анкеты мастера нет, «Стать мастером». */
  roles: ProfileLink[];
  /** Документы сервиса (публичная оферта, политика конфиденциальности) — у всех, кроме сотрудников площадки. */
  documents: ProfileLink[];
  /** История и счётчики — только у активной роли «покупатель» и только если их передали; иначе null. */
  history: HistoryModel | null;
};

type ProfileUser = Pick<CurrentUser, "role" | "roles" | "fullName" | "displayName" | "phone"> & Partial<Pick<CurrentUser, "executor">>;

type RoleUser = Pick<ProfileUser, "role" | "roles" | "executor">;

const isParty = (role: Role): boolean => role === "CLIENT" || role === "EXECUTOR";

/**
 * Роли, в которые человеку есть зачем переходить (ADR-023): в мастера — если есть анкета (в роли покупателя иначе не
 * вернуться), в покупателя — по `mayBuy` (`mayActAsBuyer` модуля: у мастера в деле — только ради прежних заказов).
 */
const usefulTargets = (user: RoleUser, mayBuy: boolean) => switchTargets(user).filter((role) => (role === "EXECUTOR" ? (user.executor ?? null) !== null : mayBuy));

/** Строки раздела «Роль»: переключение и, у покупателя без анкеты, «Стать мастером». */
export function roleLinks(user: RoleUser, mayBuy: boolean): ProfileLink[] {
  const links: ProfileLink[] = usefulTargets(user, mayBuy).map((role) => ({
    label: role === "CLIENT" && isWorkingMaster(user.executor) ? ru.oneRole.oldOrders.row : t.role.switchTo[role],
    href: switchRoleTo(role, to("/profile")),
  }));
  if (user.role === "CLIENT" && (user.executor ?? null) === null) links.push({ label: t.role.becomeMaster, href: to("/register/executor") });
  return links;
}

/**
 * Разделы мастера по статусу профиля. Одобренному — все: компания, документы, счёт для оплаты, портфолио, финансы.
 * Публичной страницы здесь нет: та же страница («Открыть публичную страницу») — в «Компании», рядом с тем, что видят
 * покупатели. На проверке и после отказа — без финансов, но со ссылкой на статус проверки. Роль есть, анкеты нет — только
 * регистрация.
 */
export function masterLinks(executor: CurrentUser["executor"] | undefined): ProfileLink[] {
  const status = masterStatusOf({ executor: executor ?? null });
  if (status === "none") return [{ label: m.register, href: to("/register/executor") }];
  const links: ProfileLink[] = [
    { label: m.company, href: to("/executor/profile") },
    { label: m.documents, href: to("/executor/profile/kyc") },
    { label: m.payout, href: to("/executor/profile/payout") },
    // Цель подсказки «Ваши работы» сценария `master-profile` (спека 2026-12-15, §4.2).
    { label: m.portfolio, href: to("/executor/portfolio"), guide: "portfolio" },
  ];
  if (status !== "approved" || !executor) return [...links, { label: m.status, href: to("/register/executor") }];
  return [...links, { label: m.finance, href: to("/executor/finance") }];
}

/**
 * Что показать на экране профиля: имя как записано, телефон, активная роль, разделы и роли. `more` — разделы роли вне
 * вкладок (`moreFor` навигации: «Вдохновение» покупателя за флагом), идут после «Моих данных». `mayBuy` — см. `roleLinks`. Чистая функция.
 */
export function profileModel(user: ProfileUser, history?: BuyerHistory, more: readonly ProfileLink[] = [], mayBuy = false): ProfileModel {
  const sections: ProfileLink[] = [];
  if (isParty(user.role)) {
    sections.push({ label: t.rows.contacts, href: to("/profile/contacts") }, {
      label: t.rows.data,
      href: to("/profile/data"),
      // Цель подсказки «Как изменить данные» сценария `master-profile`.
      guide: "my-data",
    });
  }
  sections.push(...more.map(({ label, href }) => ({ label, href })));
  sections.push({ label: t.rows.notifications, href: to("/notifications") });
  if (!isStaffRole(user.role)) sections.push({ label: t.rows.help, href: to("/help") });
  return {
    name: nameOf(user) ?? user.fullName ?? t.nameMissing,
    phone: formatPhone(user.phone),
    roleLine: usefulTargets(user, mayBuy).length > 0 ? t.roleLine(t.roleNames[user.role]) : null,
    work: user.role === "EXECUTOR" ? masterLinks(user.executor) : [],
    sections,
    roles: roleLinks(user, mayBuy),
    documents: isStaffRole(user.role)
      ? []
      : [
          { label: t.documents.offer, href: to("/offer") },
          { label: t.documents.privacy, href: to("/privacy") },
        ],
    history: user.role === "CLIENT" && history ? historyModel(history) : null,
  };
}
