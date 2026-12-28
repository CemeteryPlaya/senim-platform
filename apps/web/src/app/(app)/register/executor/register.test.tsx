import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testBin, testIin } from "@/seed/kz-id";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { count, hasClass, html } from "@/kit/test-utils";
import { consentDocument, consentTextSha256 } from "@/modules/identity";
import { computeDealMoney } from "@/modules/payments";
import { AppError } from "@/platform/errors";
import { withFeature } from "../../../../../test/factories/companies";
import { SUPPORT_HREF } from "../../_shell/support";

const h = vi.hoisted(() => ({
  user: null as unknown,
  registration: null as unknown,
  unavailable: false,
  kyc: "NOT_SUBMITTED" as string | Error,
  canCorrect: true,
  openOrders: false,
  deals: [] as { myRole: string }[],
  chosen: null as "CLIENT" | "EXECUTOR" | null,
  email: "erlan@mail.kz" as string | null | Error,
  form: { pending: false, error: null as string | null, fieldErrors: {} as Record<string, string> },
}));

vi.mock("@/modules/identity", async (original) => ({
  ...(await original<typeof import("@/modules/identity")>()),
  getCurrentUser: async () => {
    if (h.unavailable) throw new AppError("UNAVAILABLE", ru.common.errors.generic);
    return h.user;
  },
  getShellUser: async () => ({ user: h.unavailable ? null : h.user, unavailable: h.unavailable }),
  getMyRegistration: async () => h.registration,
  canCorrectIdentity: async () => h.canCorrect,
  hasOpenOrders: async () => h.openOrders,
  getOwnContacts: async () => {
    if (h.email instanceof Error) throw h.email;
    return { phone: "+77000000000", instagram: null, email: h.email };
  },
  getOwnKyc: async () => {
    if (h.kyc instanceof Error) throw h.kyc;
    return { state: h.kyc, canSubmit: true, rejectReason: null, documents: { id: 0, registration: 0 } };
  },
}));
vi.mock("@/modules/deal-core", async (original) => ({
  ...(await original<typeof import("@/modules/deal-core")>()),
  listDeals: async () => h.deals,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }),
}));
vi.mock("../../_shell/role-cookie", () => ({ recallRole: async () => h.chosen }));
vi.mock("@/platform/device", () => ({ getDevice: async () => "mobile" }));
vi.mock("../../_shell/form", () => ({ useActionForm: () => ({ ...h.form, onSubmit() {}, submit: async () => {} }) }));
vi.mock("./actions", () => ({ registerMasterAction: vi.fn(), forgetMasterChoiceAction: vi.fn() }));

const { default: RegisterPage } = await import("./page");
const { CheckSummary, NameFields } = await import("./RegisterSteps");
const { draftKey } = await import("./_parts/draft-storage");
const { initialAnswers } = await import("./_parts/steps");

const t = ru.app.masterRegister;
const clientIdentity = ru.identity.clientIdentity;
const CURRENT = { id: "c1", version: consentDocument("PD_PROCESSING").version, textSha256: consentTextSha256("PD_PROCESSING") };
const BIN = testBin("2101", 16);
const DIRECTOR_IIN = testIin("800215", 3, 41);

/** Заказчик с пройденными первыми шагами; поля переопределяет тест. */
function person(over: Record<string, unknown> = {}) {
  return {
    id: "u1",
    role: "CLIENT",
    roles: ["CLIENT"],
    executor: null,
    fullName: "Сапаров Ерлан",
    displayName: null,
    iinLast4: "1234",
    emailVerified: true,
    mfa: { required: false, verifiedAt: null },
    consents: [CURRENT],
    consentRevocationOpen: false,
    ...over,
  };
}

const registration = (status: "PENDING" | "APPROVED" | "REJECTED", over: Record<string, unknown> = {}) => ({
  status,
  legalForm: "TOO",
  legalName: "ТОО «Ағаш»",
  binIinLast4: BIN.slice(-4),
  city: "Караганда",
  yearsExperience: 7,
  rejectReason: null,
  ...over,
});

async function open(step?: string): Promise<{ redirect: string } | { out: string }> {
  try {
    const page = (await RegisterPage({ searchParams: Promise.resolve(step === undefined ? {} : { step }) })) as ReactElement;
    return { out: html(page) };
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? "";
    if (!digest.startsWith("NEXT_REDIRECT")) throw e;
    return { redirect: digest.split(";")[2] ?? "" };
  }
}

async function page(step?: string): Promise<string> {
  const res = await open(step);
  if (!("out" in res)) throw new Error(`ожидался экран, а не переход на ${res.redirect}`);
  return res.out;
}

/** Кнопка «Я хочу заказать мебель» целиком (тег с подписью) или `null`. */
const orderFirstButton = (out: string): string | null =>
  out.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${t.orderFirst}(?:(?!</button>).)*</button>`))?.[0] ?? null;

const h1 = (out: string) => out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1];
/** Экран по правилам: один h1, не больше одного главного действия; ни одного полного ИИН/БИН (12 цифр подряд). */
function expectScreen(out: string) {
  expect(count(out, "<h1")).toBe(1);
  expect(count(out, "data-primary-action")).toBeLessThanOrEqual(1);
  expect(out).not.toMatch(/\d{12}/);
  expect(out).not.toContain(BIN);
}

beforeEach(() => {
  h.user = person();
  h.registration = null;
  h.unavailable = false;
  h.kyc = "NOT_SUBMITTED";
  h.canCorrect = true;
  h.openOrders = false;
  h.deals = [];
  h.chosen = null;
  h.email = "erlan@mail.kz";
  h.form ={ pending: false, error: null, fieldErrors: {} };
});

describe("незаконченные заказы покупателя (ADR-023)", () => {
  const first = ru.oneRole.ordersFirst;

  it.each([undefined, "form", "check"])("шаг %s: вместо анкеты — «Сначала завершите свои заказы» и одно действие", async (step) => {
    h.openOrders = true;
    const out = await page(step);
    expectScreen(out);
    expect(out).toContain(first.now);
    expect(count(out, "data-primary-action")).toBe(1);
    expect(out).toMatch(new RegExp(`<button[^>]*data-primary-action[^>]*>(?:(?!</button>).)*${first.action}`));
    expect(out).not.toContain(t.steps.form);
  });

  it("мастер после отказа: причина отказа видна, а «исправить» ведёт к заказам через смену роли", async () => {
    h.openOrders = true;
    h.user = person({ role: "EXECUTOR", roles: ["CLIENT", "EXECUTOR"], executor: { id: "e1", status: "REJECTED" } });
    h.registration = registration("REJECTED", { rejectReason: "Нет фото работ" });
    expect(await page()).toContain("Нет фото работ");
    const out = await page("form");
    expect(out).toContain(first.now);
    expect(out).toContain('href="/switch-role?to=CLIENT&amp;returnTo=%2Frequests"');
  });

  it("анкета на проверке: заказы экрану статуса не мешают", async () => {
    h.openOrders = true;
    h.user = person({ role: "EXECUTOR", roles: ["CLIENT", "EXECUTOR"], executor: { id: "e1", status: "PENDING" } });
    h.registration = registration("PENDING");
    expect(await page()).toContain(t.status.pending.now);
  });
});

describe("предупреждение до анкеты: с номера мастера не заказать (ADR-023)", () => {
  it("флаг oneRole включён: видит каждый, кто подаёт анкету, и выбравший «Я мастер» на входе; «заявки сохранятся» — только покупателю", async () => {
    await withFeature("oneRole", true, async () => {
      expect(await page()).toContain(`${t.form.keepsBuyer} ${t.form.noNewOrders}`);
      h.chosen = "EXECUTOR";
      const out = await page();
      expect(out).toContain(t.form.noNewOrders);
      expect(out).not.toContain(t.form.keepsBuyer);
      h.chosen = null;
      h.user = person({ role: "EXECUTOR", roles: ["EXECUTOR"] });
      expect(await page()).toContain(t.form.noNewOrders);
    });
  });

  it("флаг выключен (по умолчанию): запрета нет — и предупреждения нет", async () => {
    expect(await page()).not.toContain(t.form.noNewOrders);
    h.chosen = "EXECUTOR";
    expect(await page()).not.toContain(t.form.noNewOrders);
  });
});

describe("регистрация мастера: кто что видит", () => {
  it("гость — что нужно и вход мастером с возвратом сюда", async () => {
    h.user = null;
    const out = await page();
    expectScreen(out);
    expect(h1(out)).toBe(t.guest.title);
    for (const step of t.guest.steps) expect(out).toContain(`<li>${step}</li>`);
    // Номер шага — номер пункта списка, без подписей «Шаг N».
    expect(out).toContain("list-decimal");
    expect(out).not.toMatch(/>Шаг \d</);
    expect(out).toContain('href="/login?role=executor&amp;next=%2Fregister%2Fexecutor"');
    expect(count(out, "data-primary-action")).toBe(1);
  });

  it("гостю сказано заранее: понадобятся ИИН и почта; пример денег — с формулой гарантии, суммы — computeDealMoney", async () => {
    h.user = null;
    const out = await page();
    expect(t.guest.steps[1]).toMatch(/ИИН.*почта/);
    const money = computeDealMoney(200_000n * 100n);
    for (const tiyn of [money.priceTiyn, money.guaranteeTiyn, money.payoutTiyn]) expect(out).toContain(formatMoney(tiyn));
    expect(out).toContain(ru.app.masterDeal.card.money.guarantee);
    expect(out).toContain(t.guest.money.note);
  });

  it("нет ни имени, ни ФИО — сначала шаг имени с возвратом сюда", async () => {
    h.user = person({ fullName: null, iinLast4: null });
    expect(await open()).toEqual({ redirect: "/welcome?next=%2Fregister%2Fexecutor" });
  });

  it("оператор — в свой дом", async () => {
    h.user = person({ role: "OPERATOR", roles: ["OPERATOR"] });
    expect(await open()).toEqual({ redirect: "/operator" });
  });

  it("нет профиля — анкета с первого шага: «Назад» на главную, пояснение для покупателя, «Дальше»", async () => {
    const out = await page();
    expectScreen(out);
    expect(h1(out)).toBe(t.steps.form);
    expect(out).toContain(ru.app.kit.wizard.step(1, 4));
    expect(out).toContain(t.backHome);
    expect(out).toContain(t.form.keepsBuyer);
    for (const form of Object.values(t.form.legalForms)) expect(out).toContain(form);
    // Пояснение — только у самозанятого; «ИП» и «ТОО» не расшифровываются.
    expect(out).toContain(t.form.descriptions.SELF_EMPLOYED);
    expect(out).not.toContain("Индивидуальный предприниматель");
    expect(out).not.toContain("Товарищество с ограниченной");
    expect(out).toContain(t.next);
  });

  it("мастер без профиля пояснения «станете мастером» не видит; анкета — его дом: на первом шаге «Назад» нет", async () => {
    h.user = person({ role: "EXECUTOR", roles: ["EXECUTOR"] });
    const out = await page();
    expect(out).not.toContain(t.form.keepsBuyer);
    expect(out).not.toContain(t.backHome);
    expect(out).not.toContain(t.orderFirst);
  });

  it("покупатель, идущий к профилю мастера: на первом шаге «Назад» нет — выход «Я хочу заказать мебель», тихая кнопка 48 px", async () => {
    h.chosen = "EXECUTOR";
    const out = await page();
    expect(out).not.toContain(t.backHome);
    expect(out).not.toContain(t.form.keepsBuyer);
    expect(out).not.toContain('href="/"');
    const exit = orderFirstButton(out);
    expect(exit).not.toBeNull();
    // Выход — под вариантами ответа, а не между вопросом и ответами.
    expect(out.indexOf(t.orderFirst)).toBeGreaterThan(out.lastIndexOf('name="legalForm"'));
    expect(hasClass(exit!, "min-h-control")).toBe(true);
    expect(exit).not.toContain("data-primary-action");
    expect(count(out, "data-primary-action")).toBe(1);
  });

  it("покупатель без выбора «Я мастер» (пришёл из профиля): «‹ Главная» есть, второй кнопки туда же нет", async () => {
    const out = await page();
    expect(out).toContain(t.backHome);
    expect(out).not.toContain(t.orderFirst);
  });

  it("выхода «Я хочу заказать мебель» нет: дальше первого шага, у мастера, после отказа", async () => {
    h.chosen = "EXECUTOR";
    const later = await page("place");
    expect(later).not.toContain(t.orderFirst);
    expect(later).toContain(`href="/register/executor?step=name"`);
    h.user = person({ role: "EXECUTOR", roles: ["EXECUTOR"] });
    expect(await page()).not.toContain(t.orderFirst);
    h.user = person({ role: "EXECUTOR", roles: ["CLIENT", "EXECUTOR"], executor: { id: "e1", status: "REJECTED" } });
    h.registration = registration("REJECTED");
    expect(await page("form")).not.toContain(t.orderFirst);
  });

  it("шаг из адреса открывается (дальше — после восстановления в браузере)", async () => {
    const out = await page("place");
    expect(h1(out)).toBe(t.steps.place);
    expect(out).toContain(`href="/register/executor?step=name"`);
  });

  it("на проверке, документы не поданы: главное действие «Загрузить документы», счёт и портфолио — строками; БИН — 4 цифры", async () => {
    h.user = person({ role: "EXECUTOR", roles: ["CLIENT", "EXECUTOR"], executor: { id: "e1", status: "PENDING" } });
    h.registration = registration("PENDING");
    const out = await page();
    expectScreen(out);
    expect(h1(out)).toBe(t.status.title);
    expect(out).toContain(t.status.pending.now);
    // Зачем документы — сказано, пока их нет; кому они нужны для допуска, экран не обещает.
    expect(out).toContain(t.status.pending.documentsWhy);
    expect(out).toContain(t.status.pending.mistake);
    for (const item of t.status.pending.checks) expect(out).toContain(item);
    expect(count(out, "data-primary-action")).toBe(1);
    expect(out.slice(out.indexOf("data-action-dock"))).toContain('href="/executor/profile/kyc"');
    expect(out.slice(out.indexOf("data-action-dock"))).toContain(t.status.pending.documents);
    expect(out).toContain('href="/executor/profile/payout"');
    expect(out).toContain('href="/executor/portfolio"');
    expect(out).toContain(`${t.status.bin}`);
    expect(out).toContain(`•••• ${BIN.slice(-4)}`);
    // Пояснение «как проходит проверка» не повторяет первую карточку.
    expect(out).not.toContain(t.form.explain.label);
    // «Как взять заказ» со строкой о проверке; главное действие по-прежнему одно.
    expect(out).toContain(`>${ru.app.masterRequests.howTo.title}</h2>`);
    expect(out).toContain(ru.app.masterRequests.howTo.beforeApproval);
    for (const step of ru.app.masterRequests.howTo.steps) expect(out).toContain(step);
  });

  it("«Ваши сделки» — только у мастера, у которого сделки есть; без сделок и у заказчика ссылки нет", async () => {
    h.user = person({ role: "EXECUTOR", roles: ["CLIENT", "EXECUTOR"], executor: { id: "e1", status: "PENDING" } });
    h.registration = registration("PENDING");
    expect(await page()).not.toContain(ru.app.masterDeal.list.yours);
    h.deals = [{ myRole: "EXECUTOR" }];
    const out = await page();
    expect(out).toMatch(new RegExp(`<a [^>]*href="/deals"[^>]*>${ru.app.masterDeal.list.yours}`));
    expect(count(out, "data-primary-action")).toBe(1);
    h.registration = registration("REJECTED");
    expect(await page()).toContain(ru.app.masterDeal.list.yours);
    h.user = person({ roles: ["CLIENT", "EXECUTOR"], executor: { id: "e1", status: "PENDING" } });
    expect(await page()).not.toContain(ru.app.masterDeal.list.yours);
  });

  it("документы отклонены — то же главное действие", async () => {
    h.registration = registration("PENDING");
    h.kyc = "REJECTED";
    expect(count(await page(), "data-primary-action")).toBe(1);
  });

  it.each(["PENDING", "VERIFIED"] as const)("документы %s — главного действия нет, строка с их состоянием", async (state) => {
    h.registration = registration("PENDING");
    h.kyc = state;
    const out = await page();
    expect(count(out, "data-primary-action")).toBe(0);
    expect(out).toContain(t.status.pending.documentsState[state]);
    expect(out).not.toContain(t.status.pending.documentsWhy);
    expect(out).toContain('href="/executor/profile/kyc"');
  });

  it("состояние документов не узнать — без главного действия, ссылка на документы", async () => {
    h.registration = registration("PENDING");
    h.kyc = new AppError("UNAVAILABLE", ru.common.errors.generic);
    const out = await page();
    expect(count(out, "data-primary-action")).toBe(0);
    expect(out).toContain(t.status.pending.documents);
  });

  it("подпись номера по форме работы: у ТОО — БИН, у ИП — ИИН", async () => {
    h.registration = registration("APPROVED", { legalForm: "IP", legalName: "ИП «Дала»" });
    const out = await page();
    expect(out).toContain(`>${t.status.iin}<`);
    expect(out).not.toContain(`>${t.status.bin}<`);
  });

  it("у самозанятого строка — «ФИО», у ИП и ТОО — «Наименование»", async () => {
    h.registration = registration("PENDING", { legalForm: "SELF_EMPLOYED", legalName: "Сапаров Ерлан" });
    const own = await page();
    expect(own).toContain(`>${t.status.fullName}<`);
    expect(own).not.toContain(`>${t.status.legalName}<`);
    h.registration = registration("PENDING");
    expect(await page()).toContain(`>${t.status.legalName}<`);
  });

  it("вошедший при недоступном identity — не экран гостя, а ошибка (граница ошибок оболочки)", async () => {
    h.unavailable = true;
    await expect(RegisterPage({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });

  it("на проверке адрес шага анкету не открывает", async () => {
    h.registration = registration("PENDING");
    expect(h1(await page("form"))).toBe(t.status.title);
  });

  it("одобрено — «Перейти к заявкам»", async () => {
    h.registration = registration("APPROVED");
    const out = await page();
    expectScreen(out);
    expect(out).toContain(t.status.approved.now);
    expect(out).toContain(`>${ru.app.masterRequests.howTo.title}</h2>`);
    expect(out).not.toContain(ru.app.masterRequests.howTo.beforeApproval);
    expect(out).toMatch(/<a [^>]*href="\/executor\/requests"[^>]*data-primary-action|<a [^>]*data-primary-action[^>]*href="\/executor\/requests"/);
  });

  it("отказ — причина и «Исправить и отправить заново» на первый шаг; с шагом — анкета с прежними данными и «Назад» к статусу", async () => {
    h.registration = registration("REJECTED", { rejectReason: "Наименование не совпадает с документами" });
    const out = await page();
    expectScreen(out);
    expect(out).toContain(t.status.rejected.reason("Наименование не совпадает с документами"));
    expect(out).toContain(t.status.rejected.action);
    expect(out).toContain('href="/register/executor?step=form"');
    // «Дальше» — чего ждать, а не повтор кнопки.
    expect(out).toContain(t.status.rejected.next);
    expect(out).not.toContain("Исправьте данные и отправьте анкету заново");
    expect(out).toContain(t.status.rejected.canFixIdentity);
    // Данные стоят в сделке — исправить их нельзя, и обещать это нельзя.
    h.canCorrect = false;
    expect(await page()).not.toContain(t.status.rejected.canFixIdentity);

    const again = await page("form");
    expect(h1(again)).toBe(t.steps.form);
    expect(again).toContain(t.backStatus);
    // Причина отказа — плашкой на шаге анкеты.
    expect(again).toContain(t.status.rejected.againTitle);
    expect(again).toContain(t.status.rejected.reason("Наименование не совпадает с документами"));
    // Прежняя форма работы выбрана.
    expect(again).toMatch(/value="TOO"[^>]*checked|checked[^>]*value="TOO"/);
  });

  it("«Указать другой ИИН» — у самозанятого и ИП, пока ИИН можно исправить; полного номера на странице нет", async () => {
    h.registration = registration("REJECTED", { legalForm: "SELF_EMPLOYED", legalName: "Сапаров Ерлан" });
    const out = await page("name");
    expect(out).toContain("•••• 1234");
    expect(out).toContain(t.name.ownIinReplace);
    h.canCorrect = false;
    const locked = await page("name");
    expect(locked).toContain("•••• 1234");
    expect(locked).not.toContain(t.name.ownIinReplace);
  });

  it("черновик вкладки забывают, когда анкету приняли; после отказа — нет: в нём правки повторной анкеты", async () => {
    const forgets = async () => JSON.stringify(((await RegisterPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ children: unknown }>).props.children).includes(draftKey("u1"));
    const base = { legalForm: "IP", legalName: "ИП Сапаров", binIinLast4: "1234", rejectReason: null, city: "Астана", yearsExperience: 5 };
    h.user = person({ role: "EXECUTOR", roles: ["CLIENT", "EXECUTOR"] });
    for (const [status, forgotten] of [["PENDING", true], ["APPROVED", true], ["REJECTED", false]] as const) {
      h.registration = { ...base, status };
      expect(await forgets()).toBe(forgotten);
    }
  });

  it("отказ без причины — пояснение, что делать", async () => {
    h.registration = registration("REJECTED");
    const out = await page();
    expect(out).toContain(t.status.rejected.noReason);
    // При отказе блока «Как взять заказ» нет: сначала исправить анкету.
    expect(out).not.toContain(ru.app.masterRequests.howTo.title);
  });
});

describe("шаги анкеты: номера и ошибки", () => {
  const too = { ...initialAnswers(), legalForm: "TOO" as const, legalName: "ТОО «Ағаш»", binIin: BIN, directorName: "Тулегенов Бауыржан", directorIin: DIRECTOR_IIN, yearsExperience: "7" };

  it("сводка ТОО: БИН и ИИН директора — только 4 цифры", () => {
    const out = html(<CheckSummary answers={too} ownIinLast4="1234" email="erlan@mail.kz" />);
    expect(out).not.toContain(BIN);
    expect(out).not.toContain(DIRECTOR_IIN);
    expect(out).toContain(`•••• ${BIN.slice(-4)}`);
    expect(out).toContain(`•••• ${DIRECTOR_IIN.slice(-4)}`);
    expect(out).toContain('href="/register/executor?step=name"');
  });

  it("ИП: ИИН личности уже записан — 4 цифры, поля ввода номера нет; отказ по номеру — плашкой", () => {
    const ip = { ...initialAnswers(), legalForm: "IP" as const };
    const out = html(<NameFields answers={ip} errors={{ ownIin: t.errors.ownIinInvalid }} onChange={() => {}} ownIinLast4="1234" />);
    expect(out).toContain("•••• 1234");
    expect(out).not.toContain('name="binIin"');
    expect(out).not.toContain('name="ownIin"');
    expect(out).toContain('name="ownerName"');
    expect(out).toContain(t.errors.ownIinInvalid);
  });

  it("самозанятый и ИП без ИИН личности: поле «Ваш ИИН (12 цифр)»; ошибка — у поля", () => {
    for (const legalForm of ["SELF_EMPLOYED", "IP"] as const) {
      const out = html(<NameFields answers={{ ...initialAnswers(), legalForm }} errors={{ ownIin: clientIdentity.iinRequired }} onChange={() => {}} ownIinLast4={null} />);
      expect(out).toContain('name="ownIin"');
      expect(out).toContain(ru.identity.registration.ownIinLabel);
      expect(out).toMatch(/data-field="ownIin"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*data-field="ownIin"/);
      expect(out).toContain(clientIdentity.iinRequired);
      expect(out).not.toContain(clientIdentity.supportLink);
    }
  });

  it("свой ИИН уже в другом профиле — под полем ссылка «Написать в поддержку»", () => {
    const out = html(<NameFields answers={{ ...initialAnswers(), legalForm: "SELF_EMPLOYED" }} errors={{ ownIin: clientIdentity.iinTaken }} onChange={() => {}} ownIinLast4={null} />);
    expect(out).toContain(clientIdentity.iinTaken);
    expect(out).toContain(`href="${SUPPORT_HREF}"`);
    const link = out.slice(out.indexOf(`href="${SUPPORT_HREF}"`));
    expect(link.slice(0, link.indexOf("</a>"))).toContain(clientIdentity.supportLink);
  });

  it("«ИИН/БИН занят» у самозанятого и ИП видна на шаге названия: под полем ИИН и плашкой под 4 цифрами", () => {
    const errors = { ownIin: t.errors.binIinTaken };
    for (const legalForm of ["SELF_EMPLOYED", "IP"] as const) {
      const answers = { ...initialAnswers(), legalForm };
      const withField = html(<NameFields answers={answers} errors={errors} onChange={() => {}} ownIinLast4={null} />);
      expect(withField).toMatch(/data-field="ownIin"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*data-field="ownIin"/);
      expect(withField).toContain(t.errors.binIinTaken);
      const recorded = html(<NameFields answers={answers} errors={errors} onChange={() => {}} ownIinLast4="1234" />);
      expect(recorded).toContain("•••• 1234");
      expect(recorded).toContain(t.errors.binIinTaken);
    }
  });

  it("ТОО: поля своего ИИН нет", () => {
    const out = html(<NameFields answers={too} errors={{}} onChange={() => {}} ownIinLast4={null} />);
    expect(out).not.toContain('name="ownIin"');
  });

  it("ТОО: БИН, директор и его ИИН; ошибки — у полей", () => {
    const out = html(<NameFields answers={{ ...too, binIin: "" }} errors={{ binIin: t.errors.binRequired }} onChange={() => {}} ownIinLast4="1234" />);
    for (const name of ["legalName", "binIin", "directorName", "directorIin"]) expect(out).toContain(`name="${name}"`);
    expect(out).not.toContain("•••• 1234");
    expect(out).toMatch(/data-field="binIin"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*data-field="binIin"/);
    expect(out).toContain(t.errors.binRequired);
  });
});

describe("шаг проверки: почта", () => {
  /** Главное действие экрана (тег целиком). */
  const primary = (out: string) => out.match(/<(a|button)\b[^>]*data-primary-action[^>]*>(?:(?!<\/(?:a|button)>).)*<\/(?:a|button)>/)?.[0] ?? "";

  it("почта подтверждена — строка с адресом, главное действие «Отправить на проверку»", async () => {
    const out = await page("check");
    expectScreen(out);
    expect(out).toContain(t.check.email);
    expect(out).toContain("erlan@mail.kz");
    expect(count(out, "data-primary-action")).toBe(1);
    expect(primary(out)).toContain(t.submit);
  });

  it("почты нет — «Не указана», единственное главное действие «Добавить почту» с возвратом на шаг проверки", async () => {
    h.user = person({ emailVerified: false });
    const out = await page("check");
    expectScreen(out);
    expect(out).toContain(t.check.email);
    expect(out).toContain(t.check.noEmail);
    expect(count(out, "data-primary-action")).toBe(1);
    expect(primary(out)).toContain(t.check.addEmail);
    expect(primary(out)).toContain('href="/email?next=%2Fregister%2Fexecutor%3Fstep%3Dcheck"');
    expect(out).not.toContain(t.submit);
  });

  it("адрес почты не прочитать — строки нет, отправка остаётся (почта подтверждена)", async () => {
    h.email = new AppError("UNAVAILABLE", ru.common.errors.generic);
    const out = await page("check");
    expect(out).not.toContain(t.check.noEmail);
    expect(primary(out)).toContain(t.submit);
  });
});
