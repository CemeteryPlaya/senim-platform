import { afterEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/platform/env";
import { consentDocument, consentTextSha256 } from "@/modules/identity";
import { homeAfterSwitch, homeFor, masterStatusOf, nextStepFor, safeNext, type StepUser } from "./auth";

const CURRENT = { id: "c1", version: consentDocument("PD_PROCESSING").version, textSha256: consentTextSha256("PD_PROCESSING") };

/** Заказчик, прошедший все первые шаги; поля переопределяет тест. */
function client(over: Partial<StepUser> = {}): StepUser {
  return {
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

/** Оператор: согласия, имени, ФИО и почты нет — его эти шаги не касаются; второй фактор пройден. */
function operator(over: Partial<StepUser> = {}): StepUser {
  return client({
    role: "OPERATOR",
    roles: ["OPERATOR"],
    fullName: null,
    iinLast4: null,
    emailVerified: false,
    consents: [],
    mfa: { required: true, verifiedAt: new Date("2026-11-13T10:00:00Z") },
    ...over,
  });
}

/** Администратор: сотрудник, как оператор, — согласие, ФИО и почта его не касаются; второй фактор пройден. */
function admin(over: Partial<StepUser> = {}): StepUser {
  return operator({ role: "ADMIN", roles: ["ADMIN"], ...over });
}

const NEXT = "/deals/1";
const Q = `?next=${encodeURIComponent(NEXT)}`;

describe("safeNext", () => {
  it.each([
    ["/deals/1", "/deals/1"],
    ["/", "/"],
    ["/?tab=money", "/?tab=money"],
    ["/deals/1#chat", "/deals/1#chat"],
    ["//evil.com", null],
    ["/\\evil.com", null],
    ["/%5Cevil.com", null],
    ["/\t/evil.com", null],
    ["https://evil.com", null],
    ["javascript:alert(1)", null],
    ["", null],
    [undefined, null],
    ["/../login", null],
    ["/deals/../login?x=1", null],
    // Закодированные точки: браузер раскрывает их в путь «/login» и «/deals/x».
    ["/%2e%2e/login", null],
    ["/deals/%2E/x", null],
    ["/login", null],
    ["/login?step=code", null],
    ["/api/files/1", null],
  ])("%j → %j", (raw, expected) => {
    expect(safeNext(raw)).toBe(expected);
  });
});

describe("nextStepFor", () => {
  it.each<[string, StepUser, string | null, "CLIENT" | "EXECUTOR" | null, string]>([
    ["без согласия — согласие с возвратом", client({ consents: [] }), NEXT, null, `/consent${Q}`],
    ["без согласия и без next — согласие без параметра", client({ consents: [] }), null, null, "/consent"],
    ["согласие прежней редакции — снова согласие", client({ consents: [{ ...CURRENT, version: "2020-01-01" }] }), NEXT, null, `/consent${Q}`],
    ["без согласия и без имени — сначала согласие", client({ consents: [], fullName: null }), NEXT, null, `/consent${Q}`],
    ["без имени и ФИО — шаг имени с возвратом", client({ fullName: null, iinLast4: null }), NEXT, null, `/welcome${Q}`],
    ["без имени и ФИО, без next — шаг имени без параметра", client({ fullName: null, iinLast4: null }), null, null, "/welcome"],
    ["имя указано, ФИО и ИИН нет — дальше (ФИО и ИИН — при оферте)", client({ fullName: null, iinLast4: null, displayName: "Ерлан" }), NEXT, null, NEXT],
    ["ФИО есть, имени нет — шаг имени не нужен", client({ displayName: null }), NEXT, null, NEXT],
    ["почта не подтверждена — не шаг входа", client({ emailVerified: false }), NEXT, null, NEXT],
    ["новичок без почты после имени — главная", client({ fullName: null, iinLast4: null, displayName: "Ерлан", emailVerified: false }), null, null, "/"],
    ["выбрал «Я мастер», имени ещё нет — шаг имени", client({ fullName: null, iinLast4: null }), null, "EXECUTOR", "/welcome"],
    [
      "выбрал «Я мастер» — после имени анкета мастера (почта не нужна)",
      client({ fullName: null, iinLast4: null, displayName: "Ерлан", emailVerified: false }),
      null,
      "EXECUTOR",
      "/register/executor",
    ],
    ["всё пройдено и next — next", client(), NEXT, null, NEXT],
    ["всё пройдено, без next — главная заказчика", client(), null, null, "/"],
    ["выбрал «Заказать мебель» — главная", client(), null, "CLIENT", "/"],
    ["заказчик без профиля мастера выбрал «Я мастер» — регистрация мастера", client(), null, "EXECUTOR", "/register/executor"],
    ["выбрал «Я мастер», но есть next — next", client(), NEXT, "EXECUTOR", NEXT],
    ["выбрал «Я мастер», но нет согласия — согласие", client({ consents: [] }), null, "EXECUTOR", "/consent"],
    [
      "мастер с одобренным профилем — главная мастера",
      client({ role: "EXECUTOR", roles: ["EXECUTOR"], executor: { id: "e1", publicNumber: 1, status: "APPROVED" } }),
      null,
      null,
      "/",
    ],
    [
      "мастер с профилем на проверке — регистрация мастера",
      client({ role: "EXECUTOR", roles: ["EXECUTOR"], executor: { id: "e1", publicNumber: 1, status: "PENDING" } }),
      null,
      "EXECUTOR",
      "/register/executor",
    ],
    ["оператор — его раздел; согласие, имя, ФИО и почта его не касаются", operator(), null, null, "/operator"],
    ["оператор с next — next", operator(), NEXT, null, NEXT],
    [
      "оператор без второго фактора — экран кода из приложения v2 с возвратом домой",
      operator({ mfa: { required: true, verifiedAt: null } }),
      null,
      null,
      `/operator/mfa?next=${encodeURIComponent("/operator")}`,
    ],
    [
      "оператор без второго фактора с next — экран кода с возвратом на next",
      operator({ mfa: { required: true, verifiedAt: null } }),
      "/operator/money",
      null,
      `/operator/mfa?next=${encodeURIComponent("/operator/money")}`,
    ],
    ["администратор — его раздел; согласие, имя, ФИО и почта его не касаются", admin(), null, null, "/admin"],
    ["администратор с next — next", admin(), "/admin/data", null, "/admin/data"],
    [
      "администратор без второго фактора — тот же экран кода из приложения v2 с возвратом в админку",
      admin({ mfa: { required: true, verifiedAt: null } }),
      null,
      null,
      `/operator/mfa?next=${encodeURIComponent("/admin")}`,
    ],
    [
      "администратор без второго фактора с next — экран кода с возвратом на next",
      admin({ mfa: { required: true, verifiedAt: null } }),
      "/admin/data",
      null,
      `/operator/mfa?next=${encodeURIComponent("/admin/data")}`,
    ],
  ])("%s", (_name, user, next, chosen, expected) => {
    expect(nextStepFor(user, next, chosen)).toBe(expected);
  });
});

describe("homeFor", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetEnvCache();
  });

  it("замерщик без флага preContractFlows — профиль (экрана замеров нет), с флагом — замеры", () => {
    // Флаги читаются через env(), а env() требует строку подключения к базе — в модульном тесте её нет.
    vi.stubEnv("DATABASE_URL", "postgresql://unit-test");
    resetEnvCache();
    expect(homeFor({ role: "MEASURER", executor: null })).toBe("/profile");
    vi.stubEnv("FEATURE_PRE_CONTRACT_FLOWS", "true");
    resetEnvCache();
    expect(homeFor({ role: "MEASURER", executor: null })).toBe("/measurer");
  });

  it("администратор — админка; выбор на первом шаге входа его не касается", () => {
    expect(homeFor({ role: "ADMIN", executor: null })).toBe("/admin");
    expect(homeFor({ role: "ADMIN", executor: null }, "EXECUTOR")).toBe("/admin");
  });

  it("мастер, выбравший «Заказать мебель», всё равно попадает в свой дом", () => {
    expect(homeFor({ role: "EXECUTOR", executor: null }, "CLIENT")).toBe("/register/executor");
  });

  it("заказчик с профилем мастера, выбравший «Я мастер», — главная (профиль уже есть)", () => {
    expect(homeFor({ role: "CLIENT", executor: { id: "e1", publicNumber: 1, status: "PENDING" } }, "EXECUTOR")).toBe("/");
  });
});

describe("homeFor мастера", () => {
  const executor = (status: "PENDING" | "APPROVED" | "REJECTED" | null) =>
    ({ role: "EXECUTOR", executor: status === null ? null : { id: "e1", publicNumber: 1, status } }) as const;

  it("одобренный — главная v2 (его «что сейчас»), а не входящие заявки", () => {
    expect(homeFor(executor("APPROVED"))).toBe("/");
  });

  it.each(["PENDING", "REJECTED", null] as const)("неодобренный (%s) — регистрация мастера: анкета и статус проверки", (status) => {
    expect(homeFor(executor(status))).toBe("/register/executor");
  });
});

describe("homeAfterSwitch", () => {
  it("дом новой роли v2 — тот же, что после входа: мастер — главная или регистрация мастера, покупатель — главная", () => {
    expect(homeAfterSwitch({ role: "EXECUTOR", executor: { id: "e1", publicNumber: 1, status: "APPROVED" } })).toBe("/");
    expect(homeAfterSwitch({ role: "EXECUTOR", executor: { id: "e1", publicNumber: 1, status: "PENDING" } })).toBe("/register/executor");
    expect(homeAfterSwitch({ role: "EXECUTOR", executor: null })).toBe("/register/executor");
    expect(homeAfterSwitch({ role: "CLIENT", executor: null })).toBe("/");
  });
});

describe("masterStatusOf", () => {
  it.each([
    [null, "none"],
    ["PENDING", "pending"],
    ["REJECTED", "rejected"],
    ["APPROVED", "approved"],
  ] as const)("%s → %s", (status, expected) => {
    expect(masterStatusOf({ executor: status === null ? null : { id: "e1", publicNumber: 1, status } })).toBe(expected);
  });
});
