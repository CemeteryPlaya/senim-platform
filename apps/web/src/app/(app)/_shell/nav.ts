import type { Role } from "@/generated/prisma/enums";
import { shell } from "@/i18n/ru/app/shell";
import { operator as operatorApp } from "@/i18n/ru/app/operator";
import { isWorkingMaster } from "@/modules/identity/client";
import { to } from "./paths";

// Навигация оболочек v2 (спека редизайна, раздел 5): у каждой роли не больше пяти вкладок — панель вкладок на телефоне
// и разделы в шапке на компьютере. Остальные разделы — на экранах (профиль, уведомления — колокольчик в шапке).

/** Иконка вкладки — ключ; компонент lucide выбирает оболочка (nav-icons.ts). */
export type NavIcon =
  | "home"
  | "masters"
  | "about"
  | "login"
  | "requests"
  | "deals"
  | "chat"
  | "finance"
  | "profile"
  | "company"
  | "portfolio"
  | "measurements"
  | "inspiration"
  | "money"
  | "kyc"
  | "consents"
  | "executors"
  | "disputes"
  | "staleRequests"
  | "income"
  | "report"
  | "submerchants"
  | "audit"
  | "types"
  | "materials"
  | "settings"
  | "stats"
  | "data";

export type NavItem = { href: string; label: string; icon: NavIcon };

/**
 * tabs — панель вкладок телефона; sections — разделы в шапке компьютера (у вошедших те же, что вкладки); action —
 * действие справа в шапке компьютера (кнопка `secondary`: главная кнопка принадлежит экрану); guest — не вошёл;
 * focus — сосредоточенная оболочка (у вошедшего не пройдены первые шаги): ни вкладок, ни разделов, ни действия — только
 * название продукта и «Выйти» (рисует оболочка).
 */
export type AppNav = {
  tabs: NavItem[];
  sections: NavItem[];
  action?: { href: string; label: string };
  guest: boolean;
  focus: boolean;
  /** Меню оператора (только у оператора): слева по группам на компьютере, «Меню» шторкой на телефоне. */
  operator?: OperatorNav;
  /**
   * Подсказки и кнопка «Как это работает» (спека 2026-12-15, R5, §4.4): роль покупателя или мастера вне шагов анкеты.
   * Нет — у гостя, оператора, замерщика, администратора и в сосредоточенной оболочке. `owner` — id вошедшего: чья память
   * вкладки (закрытые подсказки) — выход не перезагружает вкладку.
   */
  guides?: { role: "CLIENT" | "EXECUTOR"; owner: string };
};

/** Группа разделов оператора: подпись и пункты. */
export type NavGroup = { key: "queues" | "dealsReports" | "reference"; label: string; items: NavItem[] };

/**
 * Меню оператора (спека, раздел 5): 15–16 разделов в строку шапки не помещаются — на компьютере они слева по группам
 * («Очереди», «Сделки и отчёты», «Справочники и настройки»), на телефоне — в шторке «Меню». Сверху — главная, внизу —
 * профиль (как в v1).
 */
export type OperatorNav = { home: NavItem; groups: NavGroup[]; profile: NavItem };

/** Ровно то, что нужно навигации от текущего пользователя (подмножество CurrentUser из identity). */
export type NavUser = {
  /** Id пользователя — владелец памяти подсказок во вкладке (`AppNav.guides.owner`). */
  id: string;
  role: Role;
  executor: { status: "PENDING" | "APPROVED" | "REJECTED" } | null;
  /**
   * Покупатель идёт к профилю мастера (`becomingMaster`: выбрал «Я мастер», профиля ещё нет): вкладки как у неодобренного
   * мастера и без «Заказать мебель». Считает layout по cookie выбора; нет — `false`.
   */
  becomingMaster?: boolean;
  /** У идущего к профилю мастера есть сделки как у заказчика: ему остаётся вкладка «Сделки». Считает layout; нет — `false`. */
  hasBuyerDeals?: boolean;
};

/** Флаги (platform/features), от которых зависят вкладки: раздел за выключенным флагом в меню не показывается. */
export type NavFeatures = { preContractFlows: boolean; inspiration: boolean; materialsCalculator: boolean; submerchantRegistry: boolean; oneRole: boolean };

const t = shell.nav;

const R = {
  home: { href: to("/"), label: t.home, icon: "home" },
  /** «Главная» неодобренного мастера: его дом — регистрация и статус проверки (`homeFor`), а не главная v2. */
  registration: { href: to("/register/executor"), label: t.home, icon: "home" },
  masters: { href: to("/catalog"), label: t.masters, icon: "masters" },
  about: { href: to("/about"), label: t.about, icon: "about" },
  login: { href: to("/login"), label: t.login, icon: "login" },
  requests: { href: to("/requests"), label: t.requests, icon: "requests" },
  deals: { href: to("/deals"), label: t.deals, icon: "deals" },
  incoming: { href: to("/executor/requests"), label: t.requests, icon: "requests" },
  chat: { href: to("/chats"), label: t.chat, icon: "chat" },
  finance: { href: to("/executor/finance"), label: t.finance, icon: "finance" },
  profile: { href: to("/profile"), label: t.profile, icon: "profile" },
  company: { href: to("/executor/profile"), label: t.company, icon: "company" },
  portfolio: { href: to("/executor/portfolio"), label: t.portfolio, icon: "portfolio" },
  measurements: { href: to("/measurer"), label: t.measurements, icon: "measurements" },
  /** «Вдохновение» покупателя (Фаза 2): не вкладка — строка экрана «Профиль» (`moreFor`), как пункт «Ещё» меню v1. */
  inspiration: { href: to("/inspiration"), label: t.inspiration, icon: "inspiration" },
  /** Админка (спека админки): статистика платформы и данные базы web. */
  stats: { href: to("/admin"), label: t.stats, icon: "stats" },
  data: { href: to("/admin/data"), label: t.data, icon: "data" },
} as const satisfies Record<string, NavItem>;

const op = operatorApp.nav;

/** Разделы оператора (`/operator/...`). */
const OP = {
  home: { href: to("/operator"), label: op.home, icon: "home" },
  money: { href: to("/operator/money"), label: op.money, icon: "money" },
  kyc: { href: to("/operator/kyc"), label: op.kyc, icon: "kyc" },
  consents: { href: to("/operator/consents"), label: op.consents, icon: "consents" },
  executors: { href: to("/operator/executors"), label: op.executors, icon: "executors" },
  disputes: { href: to("/operator/disputes"), label: op.disputes, icon: "disputes" },
  requests: { href: to("/operator/requests"), label: op.requests, icon: "staleRequests" },
  deals: { href: to("/operator/deals"), label: op.deals, icon: "deals" },
  income: { href: to("/operator/income"), label: op.income, icon: "income" },
  report: { href: to("/operator/report"), label: op.report, icon: "report" },
  submerchants: { href: to("/operator/submerchants"), label: op.submerchants, icon: "submerchants" },
  audit: { href: to("/operator/audit"), label: op.audit, icon: "audit" },
  types: { href: to("/operator/furniture-types"), label: op.types, icon: "types" },
  materials: { href: to("/operator/materials"), label: op.materials, icon: "materials" },
  settings: { href: to("/operator/settings"), label: op.settings, icon: "settings" },
  profile: { href: to("/profile"), label: op.profile, icon: "profile" },
} as const satisfies Record<string, NavItem>;

/**
 * Пункты за флагами (по умолчанию выключены): «Замеры» замерщика — сценарии до оферты, «Вдохновение», «Цены материалов»,
 * «Реестр субмерчантов» (ADR-017).
 */
const FLAGGED: Readonly<Partial<Record<NavItem["href"], keyof NavFeatures>>> = {
  [R.measurements.href]: "preContractFlows",
  [R.inspiration.href]: "inspiration",
  [OP.materials.href]: "materialsCalculator",
  [OP.submerchants.href]: "submerchantRegistry",
};

/** Пункт не за выключенным флагом. */
const shownWith =
  (f: NavFeatures) =>
  (item: NavItem): boolean => {
    const flag = FLAGGED[item.href];
    return flag === undefined || f[flag];
  };

/** Меню оператора по группам; пункты за выключенными флагами («Цены материалов», «Реестр субмерчантов») не попадают, пустая группа — тоже. */
function operatorNav(f: NavFeatures): OperatorNav {
  const g = operatorApp.groups;
  const groups: NavGroup[] = [
    { key: "queues", label: g.queues, items: [OP.money, OP.kyc, OP.consents, OP.executors, OP.disputes, OP.requests] },
    { key: "dealsReports", label: g.dealsReports, items: [OP.deals, OP.income, OP.report, OP.submerchants, OP.audit] },
    { key: "reference", label: g.reference, items: [OP.types, OP.materials, OP.settings] },
  ];
  return {
    home: OP.home,
    groups: groups.map((group) => ({ ...group, items: group.items.filter(shownWith(f)) })).filter((group) => group.items.length > 0),
    profile: OP.profile,
  };
}

/** Все пункты меню оператора по порядку: главная, группы, профиль. */
export function operatorItems(nav: OperatorNav): NavItem[] {
  return [nav.home, ...nav.groups.flatMap((group) => group.items), nav.profile];
}

function roleTabs(user: NavUser): NavItem[] {
  switch (user.role) {
    case "CLIENT":
      // Идущий к профилю мастера: дом — анкета мастера (`/` ведёт туда же). «Компании» нет: её страница требует роль мастера.
      // Идущему со сделками заказчика «Сделки» остаётся: иначе до суток (срок выбора) путь к ним пропадает.
      if (user.becomingMaster) return user.hasBuyerDeals ? [R.registration, R.deals, R.profile] : [R.registration, R.profile];
      return [R.home, R.requests, R.deals, R.chat, R.profile];
    case "EXECUTOR":
      // Мастер: «что сейчас» на главной; финансы, компания и портфолио — из профиля и главной. Неодобренный (нет профиля,
      // на проверке, отказ): «Главная» — регистрация и статус проверки (тот же дом, что у `homeFor`; `/` его туда
      // направляет), компания — что о нём увидят покупатели.
      return user.executor?.status === "APPROVED"
        ? [R.home, R.incoming, R.deals, R.chat, R.profile]
        : [R.registration, R.company, R.profile];
    case "MEASURER":
      // Замерщик: его замеры (за флагом preContractFlows) и профиль — без флага это его дом (`homeFor`). «Чата» нет:
      // диалоги — только у сторон заявки (`requireParty`), у замерщика список пуст.
      return [R.measurements, R.profile];
    case "OPERATOR":
      // Вкладок нет: разделы оператора — меню слева по группам (компьютер) и «Меню» шторкой (телефон), см. operatorNav.
      return [];
    case "ADMIN":
      // Администратор: статистика (его дом), данные базы и профиль. Ни «Заказать мебель», ни меню оператора.
      return [R.stats, R.data, R.profile];
  }
}

/**
 * Разделы роли вне вкладок (вкладок не больше пяти): строки экрана «Профиль» — то, что в v1 было в «Ещё» меню и чего нет
 * среди вкладок v2. Покупателю — «Вдохновение» (флаг inspiration); пункты за выключенными флагами не попадают.
 */
export function moreFor(role: Role, f: NavFeatures): NavItem[] {
  const items: NavItem[] = role === "CLIENT" ? [R.inspiration] : [];
  return items.filter(shownWith(f));
}

/**
 * Меню пользователя (null — гость). Вкладки за выключенными флагами не попадают.
 * Гость: на телефоне — Главная · Мастера · О сервисе · Войти («Войти» — последняя вкладка); в шапке компьютера —
 * разделы Мастера · О сервисе (на главную ведёт название продукта), «Войти» — действие справа.
 * `options.focus` — у вошедшего есть непройденные первые шаги: сосредоточенная оболочка (см. AppNav.focus).
 */
export function navFor(user: NavUser | null, f: NavFeatures, options: { focus?: boolean } = {}): AppNav {
  // Первые шаги после входа (согласие, имя): человеку нужно пройти их, а не переходить по разделам.
  if (user && options.focus) return { tabs: [], sections: [], guest: false, focus: true };
  if (!user) {
    return {
      tabs: [R.home, R.masters, R.about, R.login],
      sections: [R.masters, R.about],
      action: { href: R.login.href, label: R.login.label },
      guest: true,
      focus: false,
    };
  }
  if (user.role === "OPERATOR") return { tabs: [], sections: [], guest: false, focus: false, operator: operatorNav(f) };
  const tabs = roleTabs(user).filter(shownWith(f));
  // Мастер в деле в роли покупателя смотрит прежние заказы: новых он не заводит (ADR-023, флаг oneRole).
  const action = user.role === "CLIENT" && !user.becomingMaster && !(f.oneRole && isWorkingMaster(user.executor)) ? { href: to("/requests/new"), label: shell.order } : undefined;
  // Идущий в мастера (роль ещё CLIENT): «Как работает сервис» рассказывает ему о работе мастера.
  const role = user.role === "CLIENT" && user.becomingMaster ? "EXECUTOR" : user.role;
  const guides = role === "CLIENT" || role === "EXECUTOR" ? { role, owner: user.id } : undefined;
  return { tabs, sections: tabs, guest: false, focus: false, ...(action ? { action } : {}), ...(guides ? { guides } : {}) };
}

/**
 * Адрес активной вкладки для aria-current="page": раздел, под которым лежит адрес (по целым сегментам), самый точный
 * из подходящих. Главная v2 подсвечивается только на самой главной; `exact` — другие такие адреса (главная оператора:
 * разделы оператора лежат под ней, но она подсвечена только на себе). `null` — адреса нет (рендер вне роутера).
 */
export function activeHref(items: readonly NavItem[], pathname: string | null, exact: readonly string[] = []): string | undefined {
  if (pathname === null) return undefined;
  const home = to("/");
  let best: string | undefined;
  for (const { href } of items) {
    const match = href === home || exact.includes(href) ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
    if (match && (best === undefined || href.length > best.length)) best = href;
  }
  return best;
}

/**
 * Действие справа в шапке компьютера на этом адресе. На экранах входа (`/login` и его шаги) кнопка «Войти» не
 * показывается: человек уже на входе, а на телефоне вкладка «Войти» остаётся активной. Остальные действия и страницы —
 * без изменений. `null` — адреса нет (рендер вне роутера): действие показывается.
 */
export function visibleAction(action: AppNav["action"], pathname: string | null): AppNav["action"] {
  if (!action || pathname === null || action.href !== R.login.href) return action;
  const onLogin = pathname === R.login.href || pathname.startsWith(`${R.login.href}/`);
  return onLogin ? undefined : action;
}

/**
 * Корневой ли это экран вкладки: адрес совпадает с адресом одной из вкладок (главная, заявки, сделки, чат, профиль), а не
 * лежит под ним. Вложенные экраны (`/deals/7`) со своей строкой «Назад» — не корневые. `null` — адреса нет: не корневой.
 */
export function isTabRoot(items: readonly NavItem[], pathname: string | null): boolean {
  if (pathname === null) return false;
  const here = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return items.some((item) => item.href === here);
}
