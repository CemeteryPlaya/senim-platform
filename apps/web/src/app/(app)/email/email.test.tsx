import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { count, html, text } from "@/kit/test-utils";
import { consentDocument, consentTextSha256 } from "@/modules/identity";

const h = vi.hoisted(() => ({
  user: null as unknown,
  chosen: null as "CLIENT" | "EXECUTOR" | null,
  form: { pending: false, error: null as string | null, fieldErrors: {} as Record<string, string> },
  /** Действие запроса кода: на шаге кода им пользуется форма повтора — у неё своё (пустое) состояние. */
  requestAction: null as unknown,
}));

vi.mock("@/modules/identity", async (original) => ({
  ...(await original<typeof import("@/modules/identity")>()),
  getCurrentUser: async () => h.user,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, replace() {} }),
}));
vi.mock("../_shell/role-cookie", () => ({ recallRole: async () => h.chosen }));
vi.mock("@/platform/device", () => ({ getDevice: async () => "mobile" }));
vi.mock("../_shell/form", () => ({
  useActionForm: (action: unknown) => ({
    ...(action === h.requestAction && h.form.fieldErrors.code ? { pending: false, error: null, fieldErrors: {} } : h.form),
    onSubmit() {},
    submit: async () => {},
  }),
}));
vi.mock("./actions", () => ({ requestEmailCodeAction: vi.fn(), verifyEmailCodeAction: vi.fn() }));

const { default: EmailPage } = await import("./page");
const { AddressStep, CodeStep, EmailFlow, refusalAfter, sentAfter } = await import("./EmailFlow");
const { emailStepHref, parseEmailStep } = await import("./steps");
h.requestAction = (await import("./actions")).requestEmailCodeAction;

const t = ru.app.onboarding.email;
const CURRENT = { id: "c1", version: consentDocument("PD_PROCESSING").version, textSha256: consentTextSha256("PD_PROCESSING") };

/** Человек, прошедший согласие и шаг имени, без подтверждённой почты; поля переопределяет тест. */
function person(over: Record<string, unknown> = {}) {
  return {
    id: "u1",
    role: "CLIENT",
    roles: ["CLIENT"],
    executor: null,
    fullName: null,
    displayName: "Ерлан",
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

const open = (params: Record<string, string> = {}) => outcome(EmailPage({ searchParams: Promise.resolve(params) }));
const h1 = (out: string) => out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1];
const dockOf = (out: string) => out.slice(out.indexOf("data-action-dock"));

beforeEach(() => {
  h.user = person();
  h.chosen = null;
  h.form = { pending: false, error: null, fieldErrors: {} };
});

describe("страница почты: не шаг входа", () => {
  it("гость — на вход с возвратом на сам экран почты (с его next)", async () => {
    h.user = null;
    expect(await open({ next: "/deals/1" })).toEqual({ redirect: `/login?next=${encodeURIComponent("/email?next=%2Fdeals%2F1")}` });
    expect(await open()).toEqual({ redirect: "/login?next=%2Femail" });
  });

  it("без согласия или имени — сначала они, с возвратом на экран почты", async () => {
    const back = encodeURIComponent("/email?next=%2Fdeals%2F1");
    h.user = person({ consents: [] });
    expect(await open({ next: "/deals/1" })).toEqual({ redirect: `/consent?next=${back}` });
    h.user = person({ displayName: null });
    expect(await open({ next: "/deals/1" })).toEqual({ redirect: `/welcome?next=${back}` });
  });

  it("почта не подтверждена и подтверждена — страница открывается (первый ввод и смена — один экран)", async () => {
    expect(await open({ next: "/deals/1" })).toHaveProperty("page");
    h.user = person({ emailVerified: true });
    expect(await open()).toHaveProperty("page");
    h.user = person({ role: "EXECUTOR", roles: ["EXECUTOR"], executor: { id: "e1", publicNumber: 1, status: "APPROVED" } });
    expect(await open({ next: "/deals/1", step: "code" })).toHaveProperty("page");
  });

  it("сотрудник площадки — в свой дом: почта у сторон сделки", async () => {
    h.user = person({ role: "OPERATOR", roles: ["OPERATOR"], mfa: { required: true, verifiedAt: new Date("2026-11-13T10:00:00Z") } });
    expect(await open()).toEqual({ redirect: "/operator" });
    expect(await open({ next: "/deals/1" })).toEqual({ redirect: "/operator" });
  });

  it("обычная шапка: «Назад» в next, без «Шаг N из M»; без next и с чужим next — «Назад: Контакты»", async () => {
    const withNext = html(((await open({ next: "/register/executor?step=check" })) as { page: React.ReactElement }).page);
    expect(withNext).toMatch(/<a [^>]*href="\/register\/executor\?step=check"/);
    expect(withNext).toContain(t.back);
    expect(withNext).not.toMatch(/шаг \d из \d/);
    for (const params of [{}, { next: "https://evil.example/x" }] as Record<string, string>[]) {
      const out = html(((await open(params)) as { page: React.ReactElement }).page);
      expect(out).toMatch(/<a [^>]*href="\/profile\/contacts"/);
      expect(out).toContain(ru.app.profile.emailChange.back);
    }
  });

  it("заголовок: без подтверждённой почты — первый ввод, с ней — «Новая почта»", async () => {
    expect(h1(html(((await open()) as { page: React.ReactElement }).page))).toBe(t.address.title);
    h.user = person({ emailVerified: true });
    expect(h1(html(((await open()) as { page: React.ReactElement }).page))).toBe(ru.app.profile.emailChange.addressTitle);
  });
});

describe("шаги в адресе страницы", () => {
  it("шаг: только code, иначе адрес; адрес почты в ссылку не попадает", () => {
    expect(parseEmailStep("code")).toBe("code");
    expect(parseEmailStep("x")).toBe("address");
    expect(parseEmailStep(undefined)).toBe("address");
    expect(emailStepHref("address", null)).toBe("/email");
    expect(emailStepHref("code", "/deals/1")).toBe("/email?step=code&next=%2Fdeals%2F1");
  });
});

const BACK = { href: "/profile/contacts", label: ru.app.profile.emailChange.back };

describe("шаг адреса", () => {
  const render = () => <AddressStep next={null} back={BACK} device="mobile" email={undefined} onSent={() => {}} />;

  it("один заголовок, «Назад» над ним, одно главное действие «Получить код» — единственная кнопка дока; счётчика шагов нет", () => {
    const out = html(render());
    expect(count(out, "<h1")).toBe(1);
    expect(h1(out)).toBe(t.address.title);
    expect(out).toMatch(/<a [^>]*href="\/profile\/contacts"/);
    expect(text(render())).not.toMatch(/шаг \d из \d/);
    expect(count(out, "data-primary-action")).toBe(1);
    const dock = dockOf(out);
    expect(count(dock, "<button")).toBe(1);
    expect(dock).toContain('form="email-address"');
    expect(dock).toContain(t.address.submit);
  });

  it("поле почты: type=email, autocomplete=email; форма отправляется POST", () => {
    const out = html(render());
    expect(out).toMatch(/<input(?=[^>]*name="email")(?=[^>]*type="email")(?=[^>]*autoComplete="email")[^>]*>/);
    expect(out).toMatch(/<form[^>]*method="post"/);
  });

  it("«Зачем почта» — по нажатию, текст пояснения не на экране", () => {
    expect(text(render())).toContain(t.explain.label);
    expect(text(render())).not.toContain(t.explain.body);
  });

  it("ошибка формата — у поля, без второй плашки; лимит — общей плашкой", () => {
    const invalid = ru.app.login.email.errors.invalid;
    h.form = { pending: false, error: invalid, fieldErrors: { email: invalid } };
    expect(count(text(render()), invalid)).toBe(1);
    expect(html(render())).toContain('aria-invalid="true"');
    h.form = { pending: false, error: ru.app.login.email.errors.tooOften, fieldErrors: {} };
    expect(html(render())).toContain('role="alert"');
    expect(text(render())).toContain(ru.app.login.email.errors.tooOften);
  });

  it("«Изменить адрес» возвращает прежний адрес в поле", () => {
    const out = html(<AddressStep next={null} back={BACK} device="mobile" email="erlan@mail.kz" onSent={() => {}} />);
    expect(out).toMatch(/<input(?=[^>]*name="email")(?=[^>]*value="erlan@mail.kz")[^>]*>/);
  });

  it("шаг кода без отправленного кода (перезагрузка) — снова шаг адреса", () => {
    const out = html(<EmailFlow step="code" next={null} back={BACK} device="mobile" />);
    expect(h1(out)).toBe(t.address.title);
  });
});

describe("шаг кода", () => {
  type Sent = Parameters<typeof CodeStep>[0]["sent"];
  const sent: Sent = { email: "erlan@mail.kz", shownCode: "123456", retryAt: Date.now() + 60_000, notice: "none" };
  const render = (over: Partial<Sent> = {}, device: "mobile" | "desktop" = "mobile") => (
    <CodeStep next="/deals/1" back={BACK} device={device} sent={{ ...sent, ...over }} onResent={() => {}} />
  );
  /** Где в разметке стоит фрагмент (для порядка элементов). */
  const at = (out: string, needle: string) => {
    const i = out.indexOf(needle);
    if (i < 0) throw new Error(`нет в разметке: ${needle}`);
    return i;
  };

  it("куда отправили, плашка с кодом, «Изменить адрес» — ссылка на шаг адреса с тем же next", () => {
    const plain = text(render());
    expect(h1(html(render()))).toBe(t.code.title);
    expect(plain).toContain(t.code.sentTo("erlan@mail.kz"));
    expect(plain).toContain(t.code.shownCode("123456"));
    expect(html(render())).toContain('href="/email?next=%2Fdeals%2F1"');
    expect(plain).toContain(t.code.changeEmail);
  });

  it("плашка кода — та же разметка, что на входе: только «Ваш код» одной строкой, без пояснения «письма не отправляются»", () => {
    const out = html(render());
    expect(out).toContain(`<span class="block tabular-nums">${t.code.shownCode("123456")}</span>`);
    expect(text(render())).not.toMatch(/не отправляются/);
  });

  it("без кода от identity плашки нет", () => {
    expect(text(render({ shownCode: null }))).not.toContain(t.code.shownCode(""));
  });

  it("код уже был отправлен (перезагрузка, запрос раньше минуты) — пояснение плашкой", () => {
    expect(text(render({ notice: "alreadySent", shownCode: null }))).toContain(t.code.alreadySent);
    expect(text(render())).not.toContain(t.code.alreadySent);
    expect(text(render({ notice: "resent" }))).toContain(t.code.resent);
  });

  it("в доке одна кнопка «Подтвердить»; во время отсчёта повтор — строка текста, не кнопка", () => {
    const out = html(render());
    expect(count(out, "data-primary-action")).toBe(1);
    expect(count(out, "<button")).toBe(1);
    const dock = dockOf(out);
    expect(dock).toContain(t.code.submit);
    expect(dock).toContain('form="email-code"');
    // «Отправить ещё раз через 1:00» (или 0:59 — время идёт): строка без кнопки.
    expect(text(render())).toContain(t.code.resendIn(60).replace(/\s\S+$/, ""));
  });

  it("телефон: поле → повтор → «Изменить адрес» → док последним (у нижнего края)", () => {
    const out = html(render());
    expect(at(out, 'name="code"')).toBeLessThan(at(out, "data-resend-code"));
    expect(at(out, "data-resend-code")).toBeLessThan(at(out, t.code.changeEmail));
    expect(at(out, t.code.changeEmail)).toBeLessThan(at(out, "data-action-dock"));
  });

  it("компьютер: поле → «Подтвердить» → повтор под ней → «Изменить адрес»", () => {
    const out = html(render({}, "desktop"));
    expect(at(out, 'name="code"')).toBeLessThan(at(out, "data-action-dock"));
    expect(at(out, "data-action-dock")).toBeLessThan(at(out, "data-resend-code"));
    expect(at(out, "data-resend-code")).toBeLessThan(at(out, t.code.changeEmail));
  });

  it("неверный код — у поля, без второй плашки", () => {
    const wrong = ru.app.login.email.errors.wrongCode(4);
    h.form = { pending: false, error: wrong, fieldErrors: { code: wrong } };
    expect(count(text(render()), wrong)).toBe(1);
  });

  it("адрес почты — в скрытых полях формы кода (подтверждается ровно он) и формы повтора, код вводится цифрами", () => {
    const out = html(render());
    const codeForm = out.slice(out.indexOf('id="email-code"'), out.indexOf('id="email-resend"'));
    expect(codeForm).toMatch(/<input(?=[^>]*type="hidden")(?=[^>]*name="email")(?=[^>]*value="erlan@mail.kz")[^>]*>/);
    expect(out.slice(out.indexOf('id="email-resend"'))).toMatch(/<input(?=[^>]*type="hidden")(?=[^>]*name="email")(?=[^>]*value="erlan@mail.kz")[^>]*>/);
    expect(out).toMatch(/<input(?=[^>]*name="code")(?=[^>]*autoComplete="one-time-code")[^>]*>/);
  });
});

describe("sentAfter: что показать после запроса кода", () => {
  const NOW = 1_000_000;
  const data = (over: Partial<{ email: string; shownCode: string | null; alreadySent: boolean }> = {}) => ({
    email: "erlan@mail.kz",
    shownCode: "123456",
    alreadySent: false,
    ...over,
  });

  it("код отправлен — без плашки, повтор через минуту", () => {
    expect(sentAfter(null, data(), false, NOW)).toEqual({ email: "erlan@mail.kz", shownCode: "123456", retryAt: NOW + 60_000, notice: "none" });
    expect(sentAfter(null, data(), true, NOW).notice).toBe("resent");
  });

  it("код уже был отправлен после перезагрузки — плашка «уже отправлен», кода на экране нет, полный интервал повтора", () => {
    expect(sentAfter(null, data({ shownCode: null, alreadySent: true }), false, NOW)).toEqual({
      email: "erlan@mail.kz",
      shownCode: null,
      retryAt: NOW + 60_000,
      notice: "alreadySent",
    });
  });

  it("тому же адресу в этой странице — прежний код заглушки остаётся на экране", () => {
    const previous = sentAfter(null, data(), false, NOW);
    expect(sentAfter(previous, data({ shownCode: null, alreadySent: true }), true, NOW + 5_000).shownCode).toBe("123456");
    expect(sentAfter(previous, data({ email: "other@mail.kz", shownCode: null, alreadySent: true }), false, NOW).shownCode).toBeNull();
  });
});

describe("refusalAfter: «код уже отправлен» на шаге адреса", () => {
  const sent = (email: string, alreadySent: boolean) => ({ email, shownCode: null, alreadySent });

  it("в этой странице код уходил на другой адрес — отказ у поля «код отправлен на другой адрес», а не шаг кода", () => {
    expect(refusalAfter("a@mail.kz", sent("b@mail.kz", true))).toBe(t.errors.otherAddress);
  });

  it("тот же адрес, страница без прежнего адреса (перезагрузка) или новый код — переход на шаг кода", () => {
    expect(refusalAfter("a@mail.kz", sent("a@mail.kz", true))).toBeNull();
    expect(refusalAfter(undefined, sent("b@mail.kz", true))).toBeNull();
    expect(refusalAfter("a@mail.kz", sent("b@mail.kz", false))).toBeNull();
  });
});

describe("смена подтверждённой почты", () => {
  const c = ru.app.profile.emailChange;

  it("шаг адреса: заголовок «Новая почта», пояснение «прежняя почта действует», один h1, «Назад»; признаков смены в форме нет", () => {
    const view = <AddressStep next={null} back={BACK} change device="mobile" email={undefined} onSent={() => {}} />;
    const out = html(view);
    expect(count(out, "<h1")).toBe(1);
    expect(h1(out)).toBe(c.addressTitle);
    expect(out).toContain('href="/profile/contacts"');
    expect(out).toContain(c.addressLead);
    expect(out).not.toContain('name="change"');
  });
});
