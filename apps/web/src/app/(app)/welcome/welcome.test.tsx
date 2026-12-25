import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { count, html, text } from "@/kit/test-utils";
import { consentDocument, consentTextSha256 } from "@/modules/identity";

const h = vi.hoisted(() => ({
  user: null as unknown,
  chosen: null as "CLIENT" | "EXECUTOR" | null,
  form: { pending: false, error: null as string | null, fieldErrors: {} as Record<string, string> },
}));

vi.mock("@/modules/identity", async (original) => ({
  ...(await original<typeof import("@/modules/identity")>()),
  getCurrentUser: async () => h.user,
}));
vi.mock("../_shell/role-cookie", () => ({ recallRole: async () => h.chosen }));
vi.mock("@/platform/device", () => ({ getDevice: async () => "mobile" }));
vi.mock("../_shell/form", () => ({ useActionForm: () => ({ ...h.form, onSubmit() {}, submit: async () => {} }) }));
vi.mock("../_shell/session-actions", () => ({ logout: vi.fn() }));
vi.mock("./actions", () => ({ nameAction: vi.fn() }));

const { default: WelcomePage } = await import("./page");
const { WelcomeForm } = await import("./WelcomeForm");

const t = ru.app.onboarding.welcome;
const CURRENT = { id: "c1", version: consentDocument("PD_PROCESSING").version, textSha256: consentTextSha256("PD_PROCESSING") };

/** Новичок, прошедший согласие, без имени, ФИО и почты; поля переопределяет тест. */
function person(over: Record<string, unknown> = {}) {
  return {
    id: "u1",
    role: "CLIENT",
    roles: ["CLIENT"],
    executor: null,
    fullName: null,
    displayName: null,
    iinLast4: null,
    emailVerified: false,
    mfa: { required: false, verifiedAt: null },
    consents: [CURRENT],
    consentRevocationOpen: false,
    ...over,
  };
}

async function outcome(p: Promise<unknown>): Promise<{ redirect: string } | { page: unknown }> {
  try {
    return { page: await p };
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? "";
    if (!digest.startsWith("NEXT_REDIRECT")) throw e;
    return { redirect: digest.split(";")[2] ?? "" };
  }
}

const open = (params: Record<string, string> = {}) => outcome(WelcomePage({ searchParams: Promise.resolve(params) }));
const pageOf = async (params: Record<string, string> = {}) => {
  const res = await open(params);
  if (!("page" in res)) throw new Error(`страница ушла: ${res.redirect}`);
  return res.page as React.ReactElement;
};
const h1 = (out: string) => out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1];

beforeEach(() => {
  h.user = person();
  h.chosen = null;
  h.form = { pending: false, error: null, fieldErrors: {} };
});

describe("страница имени: куда ведёт", () => {
  it("гость — на вход с возвратом туда, куда шёл", async () => {
    h.user = null;
    expect(await open({ next: "/deals/1" })).toEqual({ redirect: "/login?next=%2Fdeals%2F1" });
  });

  it("без согласия — сначала согласие с тем же возвратом", async () => {
    h.user = person({ consents: [] });
    expect(await open({ next: "/deals/1" })).toEqual({ redirect: "/consent?next=%2Fdeals%2F1" });
  });

  it("имя уже есть — дальше: next, без него дом; почта не нужна", async () => {
    h.user = person({ displayName: "Ерлан" });
    expect(await open({ next: "/deals/1" })).toEqual({ redirect: "/deals/1" });
    expect(await open()).toEqual({ redirect: "/" });
  });

  it("ФИО есть (прежний человек), имени нет — шаг не нужен", async () => {
    h.user = person({ fullName: "Сапаров Ерлан", iinLast4: "1234" });
    expect(await open()).toEqual({ redirect: "/" });
  });

  it("выбравший «Я мастер» с именем — в анкету мастера", async () => {
    h.user = person({ displayName: "Ерлан" });
    h.chosen = "EXECUTOR";
    expect(await open()).toEqual({ redirect: "/register/executor" });
  });

  it("нужное имя — страница с формой, без перехода (петли нет)", async () => {
    expect(await open()).toHaveProperty("page");
    expect(await open({ next: "/deals/1" })).toHaveProperty("page");
  });

  it.each(["OPERATOR", "ADMIN"] as const)("сотрудник (%s) — в свой дом без формы, и в режиме смены тоже", async (role) => {
    h.user = person({ role, roles: [role], consents: [], mfa: { required: true, verifiedAt: new Date() } });
    const home = role === "OPERATOR" ? "/operator" : "/admin";
    expect(await open()).toEqual({ redirect: home });
    expect(await open({ change: "1" })).toEqual({ redirect: home });
  });

  it("смена имени (?change=1): гость — на вход с возвратом в «Мои данные»", async () => {
    h.user = null;
    expect(await open({ change: "1" })).toEqual({ redirect: "/login?next=%2Fprofile%2Fdata" });
  });

  it("смена имени (?change=1): страница открывается и у того, у кого имя уже есть", async () => {
    h.user = person({ displayName: "Ерлан" });
    expect(await open({ change: "1" })).toHaveProperty("page");
  });
});

describe("экран имени: шаг входа", () => {
  it("один заголовок «Как к вам обращаться?», «Анкета: шаг 2 из 2», одно главное действие, «Назад» нет", async () => {
    const page = await pageOf();
    const out = html(page);
    expect(count(out, "<h1")).toBe(1);
    expect(h1(out)).toBe(t.title);
    expect(text(page)).toContain(ru.app.onboarding.step(2, 2));
    expect(count(out, "data-primary-action")).toBe(1);
    expect(out).not.toContain(t.back);
  });

  it("одно поле «Имя», пустое; форма отправляется POST; пояснений и подсказок под полем нет", async () => {
    const page = await pageOf();
    const out = html(page);
    expect(text(page)).toContain(t.name);
    expect(out).toMatch(/<input(?=[^>]*name="name")(?=[^>]*autoComplete="given-name")[^>]*>/);
    expect(out).not.toMatch(/<input(?=[^>]*name="name")(?=[^>]*value="[^"])[^>]*>/);
    expect(count(out, "<input")).toBe(2); // имя и скрытый next
    expect(out).toMatch(/<form[^>]*method="post"/);
    // ФИО и ИИН на входе не спрашиваются (ADR-018): ни их полей, ни строки «ФИО и ИИН нужны для оферты».
    const person = ru.identity.clientIdentity;
    for (const old of [ru.app.offer.identity.lead, person.fullName, person.iin]) expect(text(page)).not.toContain(old);
  });

  it("в доке одна кнопка «Продолжить», связанная с формой; «Выйти» на шаге — только в шапке оболочки", async () => {
    const out = html(await pageOf());
    const dock = out.slice(out.indexOf("data-action-dock"));
    expect(dock).toContain('form="welcome-form"');
    expect(dock).toContain(t.submit);
    expect(count(dock, "<button")).toBe(1);
    expect(out).not.toContain(ru.app.shell.logout);
  });

  it("ошибка у поля: текст один раз, поле отмечено, общей плашки поверх нет", () => {
    h.form = { pending: false, error: t.nameInvalid, fieldErrors: { name: t.nameInvalid } };
    const form = <WelcomeForm mode={{ kind: "step", step: 2, total: 2 }} next={null} defaultName={null} />;
    expect(count(text(form), t.nameInvalid)).toBe(1);
    expect(count(html(form), 'aria-invalid="true"')).toBe(1);
  });

  it("отказ без поля (сервис недоступен) — общей плашкой", () => {
    h.form = { pending: false, error: ru.common.errors.generic, fieldErrors: {} };
    const out = html(<WelcomeForm mode={{ kind: "step", step: 2, total: 2 }} next={null} defaultName={null} />);
    expect(out).toContain('role="alert"');
  });
});

describe("экран имени: смена из «Моих данных» (?change=1)", () => {
  it("обычная шапка: «Назад» в «Мои данные», без «Шаг N из 2»; имя подставлено; признак смены в форме", async () => {
    h.user = person({ displayName: "Ерлан" });
    const page = await pageOf({ change: "1" });
    const out = html(page);
    expect(h1(out)).toBe(t.title);
    expect(out).toMatch(/<a [^>]*href="\/profile\/data"/);
    expect(text(page)).toContain(t.back);
    expect(text(page)).not.toContain(ru.app.onboarding.step(2, 2));
    expect(out).toMatch(/<input(?=[^>]*name="name")(?=[^>]*value="Ерлан")[^>]*>/);
    expect(out).toMatch(/<input(?=[^>]*name="change")(?=[^>]*value="1")[^>]*>/);
    expect(count(out, "data-primary-action")).toBe(1);
  });

  it("у человека с ФИО без имени в поле — имя из ФИО (nameOf), с двумя словами ФИО — пусто", async () => {
    h.user = person({ fullName: "Сапарова Айгерим Маратовна" });
    expect(html(await pageOf({ change: "1" }))).toMatch(/<input(?=[^>]*name="name")(?=[^>]*value="Айгерим")[^>]*>/);
    h.user = person({ fullName: "Айгерим Сапарова" });
    expect(html(await pageOf({ change: "1" }))).not.toMatch(/<input(?=[^>]*name="name")(?=[^>]*value=)[^>]*>/);
  });
});
