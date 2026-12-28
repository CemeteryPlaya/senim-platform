import { describe, expect, it } from "vitest";
import { activeHref, isTabRoot, moreFor, navFor, operatorItems, visibleAction, type AppNav, type NavFeatures, type NavUser } from "./nav";
import { NAV_ICONS } from "./nav-icons";

const OFF: NavFeatures = { preContractFlows: false, inspiration: false, materialsCalculator: false, submerchantRegistry: false, oneRole: false };
const ON: NavFeatures = { preContractFlows: true, inspiration: true, materialsCalculator: true, submerchantRegistry: true, oneRole: true };

const client: NavUser = { id: "u-client", role: "CLIENT", executor: null };
const executor = (status: "PENDING" | "APPROVED" | "REJECTED"): NavUser => ({ id: "u-master", role: "EXECUTOR", executor: { status } });
const operator: NavUser = { id: "u-operator", role: "OPERATOR", executor: null };
const measurer: NavUser = { id: "u-measurer", role: "MEASURER", executor: null };
const admin: NavUser = { id: "u-admin", role: "ADMIN", executor: null };

const labels = (nav: AppNav) => nav.tabs.map((t) => t.label);
const hrefs = (nav: AppNav) => nav.tabs.map((t) => t.href);

describe("navFor: сосредоточенная оболочка первых шагов", () => {
  it.each([client, executor("APPROVED"), executor("PENDING"), measurer, admin])("вошедший с непройденными шагами (%j): ни вкладок, ни разделов, ни действия", (user) => {
    expect(navFor(user, ON, { focus: true })).toEqual({ tabs: [], sections: [], guest: false, focus: true });
  });

  it("без признака, с focus: false и у гостя оболочка прежняя", () => {
    expect(navFor(client, OFF).focus).toBe(false);
    expect(navFor(client, OFF, { focus: false })).toEqual(navFor(client, OFF));
    expect(navFor(null, OFF).focus).toBe(false);
    // Гостю сосредоточенная оболочка не нужна: у него нет шагов.
    expect(navFor(null, OFF, { focus: true })).toEqual(navFor(null, OFF));
    expect(navFor(client, OFF).tabs).toHaveLength(5);
  });
});

describe("navFor: вкладки по ролям", () => {
  it("гость, телефон: Главная · Мастера · О сервисе · Войти", () => {
    const nav = navFor(null, OFF);
    expect(labels(nav)).toEqual(["Главная", "Мастера", "О сервисе", "Войти"]);
    expect(hrefs(nav)).toEqual(["/", "/catalog", "/about", "/login"]);
    expect(nav.guest).toBe(true);
  });

  it("гость, шапка компьютера: разделы Мастера · О сервисе, «Войти» — действие справа, не раздел", () => {
    const nav = navFor(null, OFF);
    expect(nav.sections.map((s) => s.label)).toEqual(["Мастера", "О сервисе"]);
    expect(nav.sections.map((s) => s.href)).toEqual(["/catalog", "/about"]);
    expect(nav.action).toEqual({ href: "/login", label: "Войти" });
  });

  it("подписи вкладок — одно-два слова", () => {
    const users = [null, client, executor("APPROVED"), executor("PENDING"), measurer, admin];
    for (const user of users) {
      for (const { label } of navFor(user, ON).tabs) expect(label.split(" ").length, label).toBeLessThanOrEqual(2);
    }
  });

  it("покупатель: Главная · Заявки · Сделки · Чат · Профиль; в шапке те же разделы и «Заказать мебель»", () => {
    const nav = navFor(client, OFF);
    expect(labels(nav)).toEqual(["Главная", "Заявки", "Сделки", "Чат", "Профиль"]);
    expect(hrefs(nav)).toEqual(["/", "/requests", "/deals", "/chats", "/profile"]);
    expect(nav.sections).toEqual(nav.tabs);
    expect(nav.action).toEqual({ href: "/requests/new", label: "Заказать мебель" });
    expect(nav.guest).toBe(false);
  });

  it("покупатель, идущий к профилю мастера: «Главная» — анкета мастера · Профиль, без «Заказать мебель» и «Компании»", () => {
    const nav = navFor({ ...client, becomingMaster: true }, OFF);
    expect(labels(nav)).toEqual(["Главная", "Профиль"]);
    expect(hrefs(nav)).toEqual(["/register/executor", "/profile"]);
    expect(nav.sections).toEqual(nav.tabs);
    expect(nav.action).toBeUndefined();
    expect(activeHref(nav.tabs, "/register/executor")).toBe("/register/executor");
  });

  it("идущий к профилю мастера со своими сделками: Главная · Сделки · Профиль (путь к сделкам не теряется)", () => {
    const nav = navFor({ ...client, becomingMaster: true, hasBuyerDeals: true }, OFF);
    expect(labels(nav)).toEqual(["Главная", "Сделки", "Профиль"]);
    expect(hrefs(nav)).toEqual(["/register/executor", "/deals", "/profile"]);
    expect(nav.action).toBeUndefined();
  });

  it("идущий к профилю мастера без сделок: «Сделок» нет; признак сделок без «идёт к мастеру» ничего не меняет", () => {
    expect(labels(navFor({ ...client, becomingMaster: true, hasBuyerDeals: false }, OFF))).toEqual(["Главная", "Профиль"]);
    expect(navFor({ ...client, hasBuyerDeals: true }, OFF)).toEqual(navFor(client, OFF));
  });

  it("признак «идёт к профилю мастера» ложный — у покупателя всё как раньше", () => {
    expect(navFor({ ...client, becomingMaster: false }, OFF)).toEqual(navFor(client, OFF));
    expect(navFor({ ...client, becomingMaster: false }, OFF).action).toEqual({ href: "/requests/new", label: "Заказать мебель" });
  });

  it("мастер (одобрен): Главная · Заявки · Сделки · Чат · Профиль (финансы и компания — из профиля и главной)", () => {
    const nav = navFor(executor("APPROVED"), OFF);
    expect(labels(nav)).toEqual(["Главная", "Заявки", "Сделки", "Чат", "Профиль"]);
    expect(hrefs(nav)).toEqual(["/", "/executor/requests", "/deals", "/chats", "/profile"]);
    expect(nav.sections).toEqual(nav.tabs);
    expect(nav.action).toBeUndefined();
    expect(nav.guest).toBe(false);
  });

  it.each(["PENDING", "REJECTED"] as const)("мастер (%s): Главная (статус проверки) · Компания · Профиль", (status) => {
    const nav = navFor(executor(status), OFF);
    expect(labels(nav)).toEqual(["Главная", "Компания", "Профиль"]);
    expect(hrefs(nav)).toEqual(["/register/executor", "/executor/profile", "/profile"]);
    expect(nav.sections).toEqual(nav.tabs);
    expect(nav.action).toBeUndefined();
  });

  it("мастер без профиля исполнителя — как на проверке", () => {
    expect(hrefs(navFor({ id: "u-1", role: "EXECUTOR", executor: null }, OFF))).toEqual(["/register/executor", "/executor/profile", "/profile"]);
  });

  it("вкладки мастера: активная — по адресу; корневые экраны — сами вкладки", () => {
    const tabs = navFor(executor("APPROVED"), OFF).tabs;
    expect(activeHref(tabs, "/")).toBe("/");
    expect(activeHref(tabs, "/executor/requests/r1")).toBe("/executor/requests");
    expect(activeHref(tabs, "/deals/d1/sign/c1")).toBe("/deals");
    expect(activeHref(tabs, "/executor/finance")).toBeUndefined();
    expect(isTabRoot(tabs, "/executor/requests")).toBe(true);
    expect(isTabRoot(tabs, "/executor/requests/r1")).toBe(false);
  });

  it("мастер до одобрения: «Главная» — регистрация, она же активна на экранах регистрации", () => {
    const tabs = navFor(executor("PENDING"), OFF).tabs;
    expect(activeHref(tabs, "/register/executor")).toBe("/register/executor");
    expect(isTabRoot(tabs, "/register/executor")).toBe(true);
    expect(activeHref(tabs, "/")).toBeUndefined();
  });

  it("оператор: вкладок и разделов шапки нет — меню слева по группам, главная сверху, профиль снизу", () => {
    const nav = navFor(operator, ON);
    expect(nav.tabs).toEqual([]);
    expect(nav.sections).toEqual([]);
    expect(nav.action).toBeUndefined();
    expect(nav.guest).toBe(false);
    const menu = nav.operator;
    if (!menu) throw new Error("нет меню оператора");
    expect(menu.home).toMatchObject({ href: "/operator", label: "Главная" });
    expect(menu.profile).toMatchObject({ href: "/profile", label: "Профиль" });
    expect(menu.groups.map((g) => [g.label, g.items.map((i) => i.href)])).toEqual([
      [
        "Очереди",
        ["/operator/money", "/operator/kyc", "/operator/consents", "/operator/executors", "/operator/disputes", "/operator/requests"],
      ],
      ["Сделки и отчёты", ["/operator/deals", "/operator/income", "/operator/report", "/operator/submerchants", "/operator/audit"]],
      ["Справочники и настройки", ["/operator/furniture-types", "/operator/materials", "/operator/settings"]],
    ]);
    // 15 пунктов, как в v1 без прежней страницы показа, и реестр субмерчантов (ADR-017); адреса и значки не повторяются,
    // у каждого значка есть компонент.
    const items = operatorItems(menu);
    expect(items).toHaveLength(16);
    expect(new Set(items.map((i) => i.href)).size).toBe(16);
    expect(new Set(items.map((i) => i.icon)).size).toBe(16);
    for (const item of items) expect(NAV_ICONS[item.icon]).toBeDefined();
  });

  it.each([
    ["PENDING", false],
    ["APPROVED", false],
    ["REJECTED", true],
  ] as const)("роль покупателя у человека с анкетой мастера (%s): «Заказать мебель» в шапке — %s (ADR-023)", (status, shown) => {
    const nav = navFor({ ...client, executor: { status } }, { ...OFF, oneRole: true });
    expect(nav.action !== undefined).toBe(shown);
    expect(navFor({ ...client, executor: { status } }, OFF).action).toBeDefined();
    expect(hrefs(nav)).toEqual(hrefs(navFor(client, OFF)));
  });

  it("оператор: «Цены материалов» — только при включённом флаге калькулятора материалов", () => {
    const hrefsOf = (f: NavFeatures) => {
      const menu = navFor(operator, f).operator;
      return menu ? operatorItems(menu).map((i) => i.href) : [];
    };
    expect(hrefsOf(ON)).toContain("/operator/materials");
    expect(hrefsOf(OFF)).not.toContain("/operator/materials");
    expect(navFor(operator, OFF).operator?.groups.at(-1)?.items.map((i) => i.href)).toEqual(["/operator/furniture-types", "/operator/settings"]);
  });

  it("оператор: «Реестр субмерчантов» — в отчётах и только при включённом флаге реестра (ADR-017)", () => {
    const reports = (f: NavFeatures) => navFor(operator, f).operator?.groups.find((g) => g.key === "dealsReports")?.items ?? [];
    expect(reports(ON).find((i) => i.href === "/operator/submerchants")).toMatchObject({ label: "Реестр субмерчантов" });
    expect(reports({ ...ON, submerchantRegistry: false, oneRole: false }).map((i) => i.href)).toEqual(["/operator/deals", "/operator/income", "/operator/report", "/operator/audit"]);
  });

  it("оператор на втором шаге входа — сосредоточенная оболочка без меню", () => {
    expect(navFor(operator, ON, { focus: true })).toEqual({ tabs: [], sections: [], guest: false, focus: true });
  });

  it("оператор: главная подсвечена только на самой главной, раздел — на своих вложенных экранах", () => {
    const menu = navFor(operator, ON).operator;
    if (!menu) throw new Error("нет меню оператора");
    const items = operatorItems(menu);
    const exact = [menu.home.href];
    expect(activeHref(items, "/operator", exact)).toBe("/operator");
    expect(activeHref(items, "/operator/money", exact)).toBe("/operator/money");
    expect(activeHref(items, "/operator/executors/7", exact)).toBe("/operator/executors");
    expect(activeHref(items, "/operator/mfa", exact)).toBeUndefined();
    expect(activeHref(items, "/profile", exact)).toBe("/profile");
  });

  it("замерщик: «Замеры» только при включённом флаге сценариев до оферты; «Чата» нет — диалогов у замерщика нет", () => {
    expect(labels(navFor(measurer, ON))).toEqual(["Замеры", "Профиль"]);
    expect(hrefs(navFor(measurer, ON))).toEqual(["/measurer", "/profile"]);
    expect(labels(navFor(measurer, OFF))).toEqual(["Профиль"]);
    expect(hrefs(navFor(measurer, OFF))).toEqual(["/profile"]);
  });

  it("администратор: Статистика · Данные · Профиль; в шапке те же разделы, без «Заказать мебель» и без меню оператора", () => {
    for (const f of [OFF, ON]) {
      const nav = navFor(admin, f);
      expect(labels(nav)).toEqual(["Статистика", "Данные", "Профиль"]);
      expect(hrefs(nav)).toEqual(["/admin", "/admin/data", "/profile"]);
      expect(nav.tabs.map((t) => t.icon)).toEqual(["stats", "data", "profile"]);
      expect(nav.sections).toEqual(nav.tabs);
      expect(nav.action).toBeUndefined();
      expect(nav.operator).toBeUndefined();
      expect(nav.guest).toBe(false);
    }
  });

  it("администратор: «Статистика» подсвечена на главной админки, «Данные» — на таблицах и карточках", () => {
    const { tabs } = navFor(admin, OFF);
    expect(activeHref(tabs, "/admin")).toBe("/admin");
    expect(activeHref(tabs, "/admin/data")).toBe("/admin/data");
    expect(activeHref(tabs, "/admin/data/User/u1")).toBe("/admin/data");
    expect(isTabRoot(tabs, "/admin/data")).toBe(true);
    expect(isTabRoot(tabs, "/admin/data/User")).toBe(false);
  });

  it("ни в одной роли больше пяти вкладок, у каждой вкладки своя иконка и адрес", () => {
    const users = [null, client, executor("APPROVED"), executor("PENDING"), executor("REJECTED"), operator, measurer, admin];
    for (const user of users) {
      for (const f of [OFF, ON]) {
        const { tabs } = navFor(user, f);
        expect(tabs.length).toBeLessThanOrEqual(5);
        expect(new Set(tabs.map((t) => t.href)).size).toBe(tabs.length);
        expect(new Set(tabs.map((t) => t.icon)).size).toBe(tabs.length);
      }
    }
  });
});

describe("moreFor: разделы вне вкладок (строки профиля)", () => {
  it("«Вдохновение» — только покупателю и только при включённом флаге inspiration", () => {
    expect(moreFor("CLIENT", OFF)).toEqual([]);
    expect(moreFor("CLIENT", { ...OFF, inspiration: true })).toEqual([{ href: "/inspiration", label: "Вдохновение", icon: "inspiration" }]);
    for (const role of ["EXECUTOR", "OPERATOR", "MEASURER", "ADMIN"] as const) expect(moreFor(role, ON)).toEqual([]);
  });

  it("во вкладках и шапке «Вдохновения» нет ни при каком флаге (вкладок не больше пяти)", () => {
    for (const user of [null, client, executor("APPROVED"), measurer, admin]) {
      for (const f of [OFF, ON]) {
        const nav = navFor(user, f);
        expect([...nav.tabs, ...nav.sections].map((t) => t.href)).not.toContain("/inspiration");
      }
    }
    expect(NAV_ICONS.inspiration).toBeDefined();
  });
});

describe("activeHref: активная вкладка по адресу", () => {
  const tabs = navFor(client, OFF).tabs;

  it("главная подсвечивается только на самой главной", () => {
    expect(activeHref(tabs, "/")).toBe("/");
    expect(activeHref(tabs, "/settings")).toBeUndefined();
  });

  it("вложенный экран подсвечивает свой раздел", () => {
    expect(activeHref(tabs, "/deals")).toBe("/deals");
    expect(activeHref(tabs, "/deals/42")).toBe("/deals");
    expect(activeHref(tabs, "/requests/new")).toBe("/requests");
  });

  it("совпадение только по целому сегменту", () => {
    expect(activeHref(tabs, "/dealsx")).toBeUndefined();
  });

  it("выбирается самый точный раздел", () => {
    const items = [
      { href: "/executor", label: "a", icon: "company" as const },
      { href: "/executor/requests", label: "b", icon: "requests" as const },
    ];
    expect(activeHref(items, "/executor/requests/7")).toBe("/executor/requests");
  });

  it("без адреса (вне роутера) ничего не подсвечено", () => {
    expect(activeHref(tabs, null)).toBeUndefined();
  });

  it("гость на главной / — подсвечена «Главная» (раньше у гостя не было вкладки, совпадающей с /)", () => {
    const guest = navFor(null, OFF);
    expect(activeHref(guest.tabs, "/")).toBe("/");
    expect(activeHref(guest.tabs, "/catalog/5")).toBe("/catalog");
    expect(activeHref(guest.sections, "/about")).toBe("/about");
  });
});

describe("visibleAction: «Войти» в шапке компьютера не показывается на экранах входа", () => {
  const guest = navFor(null, OFF);
  it("на /login и его шагах действия нет", () => {
    expect(visibleAction(guest.action, "/login")).toBeUndefined();
    expect(visibleAction(guest.action, "/login/phone")).toBeUndefined();
  });
  it("на остальных страницах гостя кнопка остаётся; /loginx — не вход", () => {
    expect(visibleAction(guest.action, "/")?.label).toBe("Войти");
    expect(visibleAction(guest.action, "/about")?.href).toBe("/login");
    expect(visibleAction(guest.action, "/loginx")?.href).toBe("/login");
    expect(visibleAction(guest.action, null)?.href).toBe("/login");
  });
  it("другие действия (заказчика) не затрагиваются", () => {
    const client = navFor({ id: "u-1", role: "CLIENT", executor: null }, OFF);
    expect(visibleAction(client.action, "/login")).toEqual(client.action);
    expect(visibleAction(undefined, "/login")).toBeUndefined();
  });
});

describe("isTabRoot: корневой экран вкладки", () => {
  const tabs = navFor(client, OFF).tabs;

  it.each(["/", "/requests", "/deals", "/chats", "/profile", "/deals/"])("%s — корневой", (path) => {
    expect(isTabRoot(tabs, path)).toBe(true);
  });

  it.each(["/deals/7", "/requests/new", "/profile/data", "/notifications", "/catalog", ""])(
    "%s — нет",
    (path) => {
      expect(isTabRoot(tabs, path)).toBe(false);
    },
  );

  it("нет адреса и нет вкладок — нет", () => {
    expect(isTabRoot(tabs, null)).toBe(false);
    expect(isTabRoot([], "/")).toBe(false);
  });
});

describe("navFor: подсказки и «Как это работает» (спека 2026-12-15, R5, §4.4)", () => {
  it("покупатель и мастер (в том числе неодобренный и идущий к профилю мастера) — роль подсказок и чья память вкладки", () => {
    expect(navFor(client, OFF).guides).toEqual({ role: "CLIENT", owner: "u-client" });
    // Идёт в мастера: «Как работает сервис» — словами мастера, хотя роль ещё покупателя.
    expect(navFor({ ...client, becomingMaster: true }, OFF).guides).toEqual({ role: "EXECUTOR", owner: "u-client" });
    expect(navFor(executor("APPROVED"), OFF).guides).toEqual({ role: "EXECUTOR", owner: "u-master" });
    expect(navFor(executor("PENDING"), OFF).guides).toEqual({ role: "EXECUTOR", owner: "u-master" });
  });
  it("гость, оператор, замерщик, администратор и шаги анкеты — без подсказок", () => {
    expect(navFor(null, OFF).guides).toBeUndefined();
    for (const user of [operator, measurer, admin]) expect(navFor(user, ON).guides).toBeUndefined();
    expect(navFor(client, OFF, { focus: true }).guides).toBeUndefined();
    expect(navFor(executor("APPROVED"), OFF, { focus: true }).guides).toBeUndefined();
  });
});
