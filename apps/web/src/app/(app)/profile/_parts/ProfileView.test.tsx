import { describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { count, html } from "@/kit/test-utils";
import type { BuyerHistory } from "@/modules/requests";
import type { Device } from "@/platform/device";
import { withFeature } from "../../../../../test/factories/companies";

// Действия сервера в статическом рендере не вызываются; их модули тянут env и базу.
vi.mock("../../_shell/session-actions", () => ({ logout: vi.fn() }));
vi.mock("../../_shell/theme-actions", () => ({ chooseTheme: vi.fn(async () => undefined) }));

const { ProfileView } = await import("./ProfileView");
const { profileModel, roleLinks } = await import("./profile-view");

const t = ru.app.profile;

type User = Parameters<typeof profileModel>[0];
const client: User = { role: "CLIENT", roles: ["CLIENT"], fullName: "Сапаров Ерлан", displayName: null, phone: "+77001234567" };
const both = { roles: ["CLIENT", "EXECUTOR"] } satisfies Partial<User>;
const approved = { id: "e1", publicNumber: 17, status: "APPROVED" } satisfies User["executor"];
const render = (user: User, device: Device, history?: BuyerHistory) => html(<ProfileView model={profileModel(user, history)} theme="system" device={device} />);
const { masterReadiness } = await import("../../_home/master-home");
const { readinessView } = await import("../../executor/_parts/readiness-view");

describe("profileModel", () => {
  it("имя как записано, телефон форматированный; активная роль строкой — только когда есть на что переключиться", () => {
    const m = profileModel(client);
    expect(m.name).toBe("Сапаров Ерлан");
    expect(m.phone).toBe("+7 700 123 45 67");
    expect(m.roleLine).toBeNull();
    expect(profileModel({ ...client, ...both, executor: approved }).roleLine).toBe("Вы сейчас — покупатель");
    expect(profileModel({ ...client, role: "EXECUTOR", roles: ["EXECUTOR"] }).roleLine).toBeNull();
    // Мастер, который не заказывал: обе роли выданы, но переключаться незачем (ADR-023).
    expect(profileModel({ ...client, ...both, role: "EXECUTOR", executor: approved }).roleLine).toBeNull();
    expect(profileModel({ ...client, ...both, role: "EXECUTOR", executor: approved }, undefined, [], true).roleLine).toBe("Вы сейчас — мастер");
  });

  it("без имени — «Имя не указано»", () => {
    expect(profileModel({ ...client, fullName: null }).name).toBe(t.nameMissing);
  });

  it("имя: nameOf, затем ФИО, затем «Имя не указано»", () => {
    // Имя для обращения главнее ФИО.
    expect(profileModel({ ...client, displayName: "Ерлан" }).name).toBe("Ерлан");
    // ФИО из трёх слов без имени — имя из ФИО (nameOf).
    expect(profileModel({ ...client, fullName: "Сапаров Ерлан Маратович" }).name).toBe("Ерлан");
    // ФИО из двух слов без имени: порядок не угадать — ФИО как записано.
    expect(profileModel(client).name).toBe("Сапаров Ерлан");
    expect(profileModel({ ...client, fullName: null, displayName: "Ерлан" }).name).toBe("Ерлан");
    expect(profileModel({ ...client, fullName: null, displayName: null }).name).toBe(t.nameMissing);
  });

  it("разделы покупателя и мастера — контакты, мои данные, уведомления, помощь; у сотрудников только уведомления", () => {
    expect(profileModel(client).sections.map((s) => s.href)).toEqual(["/profile/contacts", "/profile/data", "/notifications", "/help"]);
    // Сотрудникам «Помощь» не показывается: её ответы — для покупателя и мастера.
    expect(profileModel({ ...client, role: "OPERATOR", roles: ["OPERATOR"] }).sections.map((s) => s.href)).toEqual(["/notifications"]);
    expect(profileModel({ ...client, role: "MEASURER", roles: ["MEASURER"] }).sections.map((s) => s.href)).toEqual(["/notifications"]);
  });

  it("разделы вне вкладок («Вдохновение» за флагом) — после «Моих данных», до уведомлений; не передали — строки нет", () => {
    const more = [{ href: "/inspiration", label: "Вдохновение", icon: "inspiration" }];
    expect(profileModel(client, undefined, more).sections).toEqual([
      { label: t.rows.contacts, href: "/profile/contacts" },
      { label: t.rows.data, href: "/profile/data", guide: "my-data" },
      { label: "Вдохновение", href: "/inspiration" },
      { label: t.rows.notifications, href: "/notifications" },
      { label: t.rows.help, href: "/help" },
    ]);
    expect(profileModel(client).sections.map((s) => s.href)).not.toContain("/inspiration");
  });

  it("роль: покупатель без анкеты — «Стать мастером»; анкета не дошла до конца (роль выдана, профиля нет) — тоже", () => {
    const become = [{ label: t.role.becomeMaster, href: "/register/executor" }];
    expect(roleLinks(client, false)).toEqual(become);
    expect(roleLinks({ ...client, ...both, executor: null }, false)).toEqual(become);
  });

  it.each(["PENDING", "APPROVED", "REJECTED"] as const)("роль: покупатель с анкетой мастера (%s) — переключение на мастера с возвратом в профиль", (status) => {
    expect(roleLinks({ ...client, ...both, executor: { ...approved, status } }, false)).toEqual([
      { label: t.role.switchTo.EXECUTOR, href: `/switch-role?to=EXECUTOR&returnTo=${encodeURIComponent("/profile")}` },
    ]);
  });

  it.each(["PENDING", "APPROVED"] as const)("роль: мастер (%s) — только «Мои прежние заказы» и только если они есть (ADR-023); правило выключено — обычное переключение", async (status) => {
    const user = { ...client, ...both, role: "EXECUTOR" as const, executor: { ...approved, status } };
    expect(roleLinks(user, false)).toEqual([]);
    const href = `/switch-role?to=CLIENT&returnTo=${encodeURIComponent("/profile")}`;
    await withFeature("oneRole", true, async () => expect(roleLinks(user, true)).toEqual([{ label: ru.oneRole.oldOrders.row, href }]));
    expect(roleLinks(user, true)).toEqual([{ label: t.role.switchTo.CLIENT, href }]);
  });

  it("роль: мастер после отказа заказывает как все — обычное переключение на покупателя", () => {
    const user = { ...client, ...both, role: "EXECUTOR" as const, executor: { ...approved, status: "REJECTED" as const } };
    expect(roleLinks(user, true).map((r) => r.label)).toEqual([t.role.switchTo.CLIENT]);
  });

  it("оператору и замерщику роли не предлагаются", () => {
    expect(roleLinks({ role: "OPERATOR", roles: ["OPERATOR"] }, true)).toEqual([]);
  });
});

const master = (status: "PENDING" | "APPROVED" | "REJECTED" | null): User => ({
  role: "EXECUTOR",
  roles: ["CLIENT", "EXECUTOR"],
  fullName: "Мастер Ерлан",
  displayName: null,
  phone: "+77001234567",
  executor: status ? { id: "e1", publicNumber: 17, status } : null,
});
const hrefs = (user: User) => profileModel(user).work.map((r) => r.href);
const WORK = ["/executor/profile", "/executor/profile/kyc", "/executor/profile/payout", "/executor/portfolio"];

describe("разделы мастера", () => {
  it("одобренный: компания, документы, счёт, портфолио, финансы (публичная страница — в «Компании»); общие разделы после них", () => {
    expect(hrefs(master("APPROVED"))).toEqual([...WORK, "/executor/finance"]);
    expect(profileModel(master("APPROVED")).sections.map((s) => s.href)).toEqual(["/profile/contacts", "/profile/data", "/notifications", "/help"]);
  });

  it("на проверке и после отказа: без финансов и публичного профиля, со ссылкой на статус проверки", () => {
    for (const status of ["PENDING", "REJECTED"] as const) expect(hrefs(master(status))).toEqual([...WORK, "/register/executor"]);
  });

  it("роль мастера без анкеты — ссылка на регистрацию", () => {
    expect(hrefs(master(null))).toEqual(["/register/executor"]);
  });

  it("покупатель, в том числе с профилем мастера, разделов мастера не видит", () => {
    expect(profileModel(client).work).toEqual([]);
    expect(profileModel({ ...master("APPROVED"), role: "CLIENT" }).work).toEqual([]);
  });

  it.each(["mobile", "desktop"] as const)("%s: раздел «Работа мастера» с ссылками; у покупателя его нет; главного действия нет", (device) => {
    const out = render(master("APPROVED"), device);
    expect(out).toContain(`>${ru.app.masterProfile.sectionsTitle}</h2>`);
    for (const href of [...WORK, "/executor/finance"]) expect(out).toContain(`href="${href}"`);
    expect(out).not.toContain('href="/executors/17"');
    expect(count(out, "data-primary-action")).toBe(0);
    expect(count(out, "<h1")).toBe(1);
    expect(render(client, device)).not.toContain(ru.app.masterProfile.sectionsTitle);
  });
});

describe.each(["mobile", "desktop"] as const)("готовность профиля мастера во вкладке «Профиль» (%s)", (device) => {
  const r = masterReadiness({ docs: { kyc: "VERIFIED", payoutSet: true }, about: "", publishedWorks: 0, offered: false, primaryHref: null });
  const view = r && readinessView(r);
  const withReadiness = () => html(<ProfileView model={profileModel(master("APPROVED"))} theme="system" device={device} readiness={view} />);

  it("блок готовности — над разделами мастера; строка «Портфолио» — цель подсказки; главного действия нет", () => {
    const out = withReadiness();
    expect(out).toContain(ru.app.masterGuides.readiness.label(2, 5));
    expect(out.indexOf('data-guide="readiness"')).toBeGreaterThan(-1);
    expect(out.indexOf('data-guide="readiness"')).toBeLessThan(out.indexOf(`>${ru.app.masterProfile.sectionsTitle}</h2>`));
    expect(out).toMatch(/<a [^>]*href="\/executor\/portfolio"[^>]*data-guide="portfolio"|<a [^>]*data-guide="portfolio"[^>]*href="\/executor\/portfolio"/);
    expect(count(out, "data-primary-action")).toBe(0);
  });

  it("без готовности (100%, сбой чтения, не мастер) — блока нет", () => {
    expect(render(master("APPROVED"), device)).not.toContain('data-guide="readiness"');
    expect(render(client, device)).not.toContain('data-guide="readiness"');
  });
});

describe.each(["mobile", "desktop"] as const)("ProfileView (%s)", (device) => {
  it("один h1, нет главного действия, разделы ссылками со шевроном, «Оформление» и «Выйти»", () => {
    const out = render(client, device);
    expect(count(out, "<h1")).toBe(1);
    expect(count(out, "data-primary-action")).toBe(0);
    for (const href of ["/profile/contacts", "/profile/data", "/notifications", "/help"]) expect(out).toContain(`href="${href}"`);
    expect(out).toContain(`>${t.theme.title}</h2>`);
    expect(out).toContain(ru.app.shell.logout);
    expect(out).toContain("Сапаров Ерлан");
    expect(out).toContain("+7 700 123 45 67");
  });

  it("смена роли — только когда есть что менять: на компьютере разделом «Роль», на телефоне — последней строкой разделов", () => {
    const out = render(client, device);
    expect(out).toContain('href="/register/executor"');
    expect(out).toContain(t.role.becomeMaster);
    if (device === "desktop") expect(out).toContain(`>${t.role.title}</h2>`);
    else {
      expect(out).not.toContain(`>${t.role.title}</h2>`);
      expect(out.indexOf(t.role.becomeMaster)).toBeGreaterThan(out.indexOf('href="/help"'));
    }
    const staff = render({ ...client, role: "OPERATOR", roles: ["OPERATOR"] }, device);
    expect(staff).not.toContain(`>${t.role.title}</h2>`);
    expect(staff).not.toContain(t.role.becomeMaster);
  });

  it("«Оформление»: подпись переключателя — только для диктора", () => {
    expect(render(client, device)).toContain(`<legend class="sr-only">${t.theme.legend}</legend>`);
  });
});

const row = (over: Partial<BuyerHistory["rows"][number]>): BuyerHistory["rows"][number] => ({
  requestId: "r1",
  title: "Кухня",
  executorLabel: null,
  priceTiyn: null,
  state: "progress",
  href: "/requests/r1",
  at: new Date("2026-11-10T10:00:00Z"),
  ...over,
});
const history: BuyerHistory = {
  counts: { orders: 4, deals: 3, successful: 1 },
  rows: [
    row({ requestId: "a", title: "Шкаф", state: "success", executorLabel: "Мастер Асет", priceTiyn: 12_000_000n, href: "/deals/d1" }),
    row({ requestId: "b", title: "Стол", state: "failed", href: "/deals/d2" }),
    row({ requestId: "c", title: "Кровать", state: "cancelled" }),
    row({ requestId: "d", title: "Полка", state: "progress", href: "/requests/d" }),
  ],
};
const h = t.history;

describe("история покупателя", () => {
  it("модель: счётчики и строки в порядке модуля, адреса v2, тон по статусу", () => {
    const m = profileModel(client, history).history!;
    expect(m.stats).toEqual([
      { label: "Заявки", value: 4 },
      { label: "Сделки", value: 3 },
      { label: "Завершено", value: 1 },
    ]);
    expect(m.rows.map((r) => r.title)).toEqual(["Шкаф", "Стол", "Кровать", "Полка"]);
    // Дата заявки — с предлогом, как в «Моих заявках».
    for (const r of m.rows) expect(r.date).toMatch(/^от\s\d/);
    expect(m.rows.map((r) => r.href)).toEqual(["/deals/d1", "/deals/d2", "/requests/r1", "/requests/d"]);
    // Плашка — только у законченных; идущий заказ без пометки (жёлтый — только «нужно ваше действие»).
    expect(m.rows.map((r) => r.status)).toEqual([
      { text: h.status.success, tone: "accent" },
      { text: h.status.failed, tone: "danger" },
      { text: h.status.cancelled, tone: "neutral" },
      null,
    ]);
  });

  it.each([
    [0, "Заявок", "Сделок"],
    [1, "Заявка", "Сделка"],
    [2, "Заявки", "Сделки"],
    [5, "Заявок", "Сделок"],
    [11, "Заявок", "Сделок"],
    [21, "Заявка", "Сделка"],
  ])("подписи сводки склоняются по числу: %i", (n, orders, deals) => {
    const m = profileModel(client, { ...history, counts: { orders: n, deals: n, successful: n } }).history!;
    expect(m.stats.map((s) => s.label)).toEqual([orders, deals, "Завершено"]);
  });

  it("без истории (мастер, сотрудник, не передана) — модель без блока", () => {
    expect(profileModel(client).history).toBeNull();
    expect(profileModel(master("APPROVED"), history).history).toBeNull();
    expect(profileModel({ ...client, role: "OPERATOR", roles: ["OPERATOR"] }, history).history).toBeNull();
  });

  it.each(["mobile", "desktop"] as const)("%s: счётчики, строки-ссылки со статусом, мастер и сумма, вопросы и ответы внизу", (device) => {
    const out = render(client, device, history);
    expect(out).toContain(`>${h.title}</h2>`);
    for (const label of [h.stats.orders(4), h.stats.deals(3), h.stats.successful]) expect(out).toContain(label);
    for (const href of ["/deals/d1", "/deals/d2", "/requests/r1", "/requests/d"]) expect(out).toContain(`href="${href}"`);
    for (const label of Object.values(h.status)) expect(count(out, `>${label}</span>`)).toBe(1);
    expect(out).not.toContain("В процессе");
    // Три числа сводки в одну строку.
    expect(out).toMatch(/role="group" aria-label="[^"]*" class="[^"]*\*:min-w-min \*:flex-1/);
    expect(out).toContain("Мастер Асет");
    expect(out).toContain("120");
    expect(count(out, "data-primary-action")).toBe(0);
    expect(count(out, "<h1")).toBe(1);
    // Вопросы и ответы — после выхода из аккаунта нет, после истории — да; ответ закрыт, но в разметке.
    expect(out).toContain(`>${h.faq.title}</h2>`);
    expect(out).toMatch(/<details(?![^>]*\sopen)/);
    expect(out).toContain(h.faq.statuses.title);
    for (const line of h.faq.statuses.paragraphs) expect(out).toContain(line);
    expect(out.indexOf(h.title)).toBeLessThan(out.indexOf(h.faq.title));
    expect(out.indexOf(h.faq.title)).toBeLessThan(out.indexOf(ru.app.shell.logout));
  });

  it("пустая история — короткий текст вместо списка; счётчики нули", () => {
    const out = render(client, "mobile", { counts: { orders: 0, deals: 0, successful: 0 }, rows: [] });
    expect(out).toContain(h.empty.title);
    expect(out).toContain(h.empty.body);
  });

  it("у мастера и без истории — прежний вид, без истории и вопросов", () => {
    for (const out of [render(master("APPROVED"), "mobile", history), render(client, "mobile")]) {
      expect(out).not.toContain(h.title);
      expect(out).not.toContain(h.faq.title);
      expect(count(out, "<details")).toBe(0);
    }
  });
});

describe("документы сервиса: публичная оферта и политика конфиденциальности", () => {
  it("у покупателя и мастера — ссылки на /offer и /privacy; у сотрудников площадки их нет", () => {
    const docs = [
      { label: t.documents.offer, href: "/offer" },
      { label: t.documents.privacy, href: "/privacy" },
    ];
    expect(profileModel(client).documents).toEqual(docs);
    expect(profileModel(master("APPROVED")).documents).toEqual(docs);
    expect(profileModel({ ...client, role: "OPERATOR", roles: ["OPERATOR"] }).documents).toEqual([]);
  });

  it.each(["mobile", "desktop"] as const)("%s: раздел «Документы сервиса» с двумя строками-ссылками после разделов профиля", (device) => {
    const out = render(client, device);
    const at = out.indexOf(`>${t.documents.title}</h2>`);
    expect(at).toBeGreaterThan(out.indexOf('href="/help"'));
    const section = out.slice(at);
    expect(section).toContain('href="/offer"');
    expect(section).toContain('href="/privacy"');
    expect(render({ ...client, role: "OPERATOR", roles: ["OPERATOR"] }, device)).not.toContain(t.documents.title);
  });
});
