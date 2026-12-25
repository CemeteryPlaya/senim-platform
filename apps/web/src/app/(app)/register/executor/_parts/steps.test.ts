import { describe, expect, it, vi } from "vitest";
import { testBin, testIin } from "@/seed/kz-id";
import { ru } from "@/i18n/ru";
import { AppError } from "@/platform/errors";
import { isAlreadyRegistered, v2Failure } from "./errors";
import type { Answers } from "./schema";
import {
  addEmailHref,
  afterStep,
  backOf,
  draftOf,
  guestLoginHref,
  initialAnswers,
  numbersTyped,
  parseStep,
  persistable,
  prefillSigner,
  reachableStep,
  refreshAfterFailure,
  restoreAnswers,
  retypeNotice,
  SECRET_FIELDS,
  stepHref,
  summaryRows,
  typedBefore,
} from "./steps";

const t = ru.app.masterRegister;
const OWN_IIN = testIin("910803", 3, 21);
const BIN = testBin("2101", 16);
const DIRECTOR_IIN = testIin("800215", 3, 41);
const too: Answers = {
  ...initialAnswers(),
  legalForm: "TOO",
  legalName: "ТОО «Ағаш»",
  binIin: BIN,
  directorName: "Тулегенов Бауыржан",
  directorIin: DIRECTOR_IIN,
  city: "Алматы",
  yearsExperience: "7",
};

describe("адреса и «Назад»", () => {
  it("шаг — в адресе, неизвестный — null", () => {
    expect(stepHref("name")).toBe("/register/executor?step=name");
    expect(parseStep("place")).toBe("place");
    expect(parseStep("pay")).toBeNull();
    expect(parseStep(undefined)).toBeNull();
  });

  it("с первого шага — на главную (после отказа — к статусу), дальше — на прошлый шаг с его заголовком", () => {
    expect(backOf("form", "home")).toEqual({ href: "/", label: t.backHome });
    expect(backOf("form", "status")).toEqual({ href: "/register/executor", label: t.backStatus });
    expect(backOf("name", "home")).toEqual({ href: "/register/executor?step=form", label: t.steps.form });
    expect(backOf("check", "status")).toEqual({ href: "/register/executor?step=place", label: t.steps.place });
  });

  it("анкета — дом человека (мастер без профиля, идущий к профилю мастера): на первом шаге «Назад» нет, дальше — к прошлому шагу", () => {
    expect(backOf("form", "home", true)).toBeUndefined();
    expect(backOf("name", "home", true)).toEqual({ href: "/register/executor?step=form", label: t.steps.form });
    expect(backOf("check", "home", true)).toEqual({ href: "/register/executor?step=place", label: t.steps.place });
  });

  it("гость — на вход мастером с возвратом сюда", () => {
    expect(guestLoginHref()).toBe("/login?role=executor&next=%2Fregister%2Fexecutor");
  });
});

describe("почта — сразу после первого шага", () => {
  it("адрес возврата закодирован целиком: второй «?» не теряется", () => {
    expect(addEmailHref("name")).toBe("/email?next=%2Fregister%2Fexecutor%3Fstep%3Dname");
    expect(addEmailHref("check")).toBe("/email?next=%2Fregister%2Fexecutor%3Fstep%3Dcheck");
  });

  it("«Дальше» с первого шага без почты — на экран почты, с почтой — на шаг 2; с других шагов — к следующему", () => {
    expect(afterStep("form", false)).toBe(addEmailHref("name"));
    expect(afterStep("form", true)).toBe(stepHref("name"));
    expect(afterStep("name", false)).toBe(stepHref("place"));
    expect(afterStep("place", true)).toBe(stepHref("check"));
  });

  it("без почты открыт только первый шаг (адресом или «Назад» её не обойти); с почтой — не дальше незаполненного", () => {
    for (const wanted of [0, 1, 3]) expect(reachableStep(wanted, too, false, false)).toBe(0);
    expect(reachableStep(3, too, false, true)).toBe(3);
    expect(reachableStep(1, too, false, true)).toBe(1);
    expect(reachableStep(3, { ...too, binIin: "" }, false, true)).toBe(1);
  });
});

describe("начальные значения и черновик вкладки", () => {
  it("пустая анкета — город не подставлен; после отказа — прежние форма, наименование, город и опыт", () => {
    expect(initialAnswers()).toMatchObject({ legalForm: "", legalName: "", city: "", yearsExperience: "" });
    const previous = { legalForm: "IP" as const, legalName: "ИП «Дала»", city: "Караганда", yearsExperience: "0" };
    expect(initialAnswers(previous)).toMatchObject({ ...previous, ownIin: "", binIin: "" });
  });

  it("ФИО личности — в наименование самозанятого и владельца ИП, только в пустое поле", () => {
    const empty = initialAnswers();
    expect(prefillSigner({ ...empty, legalForm: "SELF_EMPLOYED" }, "Сапаров Ерлан").legalName).toBe("Сапаров Ерлан");
    expect(prefillSigner({ ...empty, legalForm: "IP" }, "Сапаров Ерлан")).toMatchObject({ legalName: "", ownerName: "Сапаров Ерлан" });
    expect(prefillSigner({ ...empty, legalForm: "IP", ownerName: "Другой Человек" }, "Сапаров Ерлан").ownerName).toBe("Другой Человек");
    expect(prefillSigner({ ...empty, legalForm: "TOO" }, "Сапаров Ерлан")).toMatchObject({ legalName: "", directorName: "" });
    expect(prefillSigner({ ...empty, legalForm: "SELF_EMPLOYED" }, null).legalName).toBe("");
  });

  it("БИН и ИИН директора в хранилище не попадают и из него не берутся", () => {
    const stored = JSON.stringify(persistable(too));
    expect(stored).not.toContain(BIN);
    expect(stored).not.toContain(DIRECTOR_IIN);
    expect(stored).toContain("ТОО «Ағаш»");
    const back = restoreAnswers(initialAnswers(), { ...JSON.parse(stored), binIin: BIN, directorIin: DIRECTOR_IIN });
    expect(back).toMatchObject({ legalForm: "TOO", legalName: "ТОО «Ағаш»", binIin: "", directorIin: "" });
  });

  it("свой ИИН (самозанятый и ИП) — в числе номеров, которые браузер не хранит", () => {
    expect(SECRET_FIELDS).toContain("ownIin");
    const a: Answers = { ...initialAnswers(), legalForm: "SELF_EMPLOYED", legalName: "Сапаров Ерлан", ownIin: OWN_IIN };
    const stored = JSON.stringify(persistable(a));
    expect(stored).not.toContain(OWN_IIN);
    expect(stored).not.toContain(OWN_IIN.slice(0, 8));
    expect(restoreAnswers(initialAnswers(), { ...JSON.parse(stored), ownIin: OWN_IIN })).toMatchObject({ legalName: "Сапаров Ерлан", ownIin: "" });
  });

  it("номера вводили — в черновике только имена полей, без цифр; не вводили или черновик чужой — пусто", () => {
    expect(numbersTyped(initialAnswers())).toEqual([]);
    expect(numbersTyped({ ...initialAnswers(), ownIin: "9" }, ["binIin"])).toEqual(["ownIin", "binIin"]);
    const saved: unknown = JSON.parse(JSON.stringify(draftOf(too)));
    expect(JSON.stringify(saved)).not.toContain(BIN);
    expect(typedBefore(saved)).toEqual(["binIin", "directorIin"]);
    expect(restoreAnswers(initialAnswers(), saved)).toMatchObject({ legalName: "ТОО «Ағаш»", binIin: "" });
    for (const other of [draftOf(initialAnswers()), persistable(too), null, "x", { typed: true }, { typed: ["city", 1] }]) expect(typedBefore(other)).toEqual([]);
  });

  it("«введите снова» — только про номер своей формы работы, который вводили и который пропал", () => {
    const form = (legalForm: Answers["legalForm"]): Answers => ({ ...initialAnswers(), legalForm });
    expect(retypeNotice(form("TOO"), ["binIin"], true)).toBe(t.name.numbersNotSaved);
    expect(retypeNotice({ ...form("TOO"), binIin: BIN }, ["binIin"], true)).toBeNull();
    expect(retypeNotice(form("TOO"), ["ownIin"], true)).toBeNull();
    // БИН вводили как ТОО, потом выбрали другую форму: свой ИИН не вводили.
    for (const other of ["SELF_EMPLOYED", "IP"] as const) {
      expect(retypeNotice(form(other), ["binIin", "directorIin"], true)).toBeNull();
      expect(retypeNotice(form(other), ["ownIin"], true)).toBe(t.name.ownIinNotSaved);
      // ИИН личности уже записан: поля нет — вводить нечего.
      expect(retypeNotice(form(other), ["ownIin"], false)).toBeNull();
    }
  });

  it("испорченное и чужое в хранилище отбрасывается", () => {
    const initial = initialAnswers();
    expect(restoreAnswers(initial, null)).toEqual(initial);
    expect(restoreAnswers(initial, ["x"])).toEqual(initial);
    expect(restoreAnswers(initial, { legalForm: "OOO", city: 5, extra: "x", legalName: "ИП «Дала»" })).toEqual({ ...initial, legalName: "ИП «Дала»" });
  });
});

describe("сводка последнего шага", () => {
  it("ТОО: БИН и ИИН директора — только последние 4 цифры, каждая строка ведёт на свой шаг", () => {
    const rows = summaryRows({ ...too, binIin: `${BIN.slice(0, 6)} ${BIN.slice(6)}` }, "9999");
    const all = JSON.stringify(rows);
    expect(all).not.toContain(BIN.slice(0, 8));
    expect(all).not.toContain(DIRECTOR_IIN.slice(0, 8));
    expect(rows).toContainEqual({ label: t.check.bin, value: `•••• ${BIN.slice(-4)}`, step: "name" });
    expect(rows).toContainEqual({ label: t.check.directorIin, value: `•••• ${DIRECTOR_IIN.slice(-4)}`, step: "name" });
    // ИИН личности у ТОО не показывается: номер организации — БИН.
    expect(all).not.toContain("9999");
    expect(rows.map((r) => r.step)).toEqual(["form", "name", "name", "name", "name", "place", "place"]);
  });

  it("самозанятый: ФИО и записанный ИИН личности (4 цифры); из места — только город; опыт словами", () => {
    const rows = summaryRows({ ...initialAnswers(), legalForm: "SELF_EMPLOYED", legalName: "Сапаров Ерлан", city: "Шымкент", yearsExperience: "1" }, "1234");
    expect(rows).toEqual([
      { label: t.check.form, value: t.form.legalForms.SELF_EMPLOYED, step: "form" },
      { label: t.check.fullName, value: "Сапаров Ерлан", step: "name" },
      { label: t.check.ownIin, value: "•••• 1234", step: "name" },
      { label: t.check.city, value: "Шымкент", step: "place" },
      { label: t.check.experience, value: "1 год", step: "place" },
    ]);
  });

  it("ИИН личности ещё нет: строка ИИН — последние 4 цифры введённого в анкете", () => {
    const a: Answers = { ...initialAnswers(), legalForm: "IP", legalName: "ИП «Дала»", ownerName: "Сапаров Ерлан", ownIin: `${OWN_IIN.slice(0, 6)} ${OWN_IIN.slice(6)}`, yearsExperience: "3" };
    const rows = summaryRows(a, null);
    expect(rows).toContainEqual({ label: t.check.ownIin, value: `•••• ${OWN_IIN.slice(-4)}`, step: "name" });
    expect(JSON.stringify(rows)).not.toContain(OWN_IIN.slice(0, 8));
    // Новый ИИН вместо записанного (ADR-021): в сводке — тот, что уйдёт.
    expect(summaryRows(a, "1234")).toContainEqual({ label: t.check.ownIin, value: `•••• ${OWN_IIN.slice(-4)}`, step: "name" });
    expect(summaryRows({ ...a, ownIin: "" }, "1234")).toContainEqual({ label: t.check.ownIin, value: "•••• 1234", step: "name" });
    expect(summaryRows({ ...a, ownIin: "" }, null).some((r) => r.label === t.check.ownIin)).toBe(false);
  });
});

describe("отказы регистрации → тексты и поля v2", () => {
  const reg = ru.identity.registration.errors;
  const person = ru.identity.clientIdentity;
  const mapped = (e: AppError, form: "SELF_EMPLOYED" | "IP" | "TOO" = "TOO") => {
    const out = v2Failure(e, form) as AppError;
    return { code: out.code, message: out.message, fields: (out.details?.["fieldErrors"] ?? null) as Record<string, string[]> | null };
  };

  it("«уже подали» — не ошибка, а тот же итог", () => {
    expect(isAlreadyRegistered(new AppError("CONFLICT", reg.alreadyRegistered))).toBe(true);
    expect(isAlreadyRegistered(new AppError("CONFLICT", reg.partyExists))).toBe(false);
    expect(isAlreadyRegistered(new Error(reg.alreadyRegistered))).toBe(false);
  });

  it("номер занят — у ТОО у поля БИН, у ИП и самозанятого — у своего ИИН (поля БИН у них нет), текстом v2", () => {
    const taken = new AppError("CONFLICT", reg.binIinTaken);
    expect(mapped(taken)).toEqual({ code: "CONFLICT", message: t.errors.binIinTaken, fields: { binIin: [t.errors.binIinTaken] } });
    expect(mapped(taken, "IP")).toEqual({ code: "CONFLICT", message: t.errors.binIinTaken, fields: { ownIin: [t.errors.binIinTaken] } });
    expect(mapped(taken, "SELF_EMPLOYED")).toEqual({ code: "CONFLICT", message: t.errors.binIinTaken, fields: { ownIin: [t.errors.binIinTaken] } });
  });

  it("неверный номер или нет личности: у ТОО — БИН, у ИП и самозанятого — свой ИИН (поле ownIin, а не скрытый БИН)", () => {
    const e = new AppError("VALIDATION", reg.binIinInvalid, { fieldErrors: { binIin: [reg.binIinInvalid] } });
    expect(mapped(e).fields).toEqual({ binIin: [t.errors.bin] });
    expect(mapped(e, "IP").fields).toEqual({ ownIin: [t.errors.ownIinInvalid] });
    const missing = new AppError("VALIDATION", reg.personMissing, { fieldErrors: { binIin: [reg.personMissing] } });
    expect(mapped(missing, "SELF_EMPLOYED").fields).toEqual({ ownIin: [t.errors.ownIinInvalid] });
    expect(mapped(missing, "IP").fields).toEqual({ ownIin: [t.errors.ownIinInvalid] });
  });

  it("ошибки личности (запись своего ИИН) проходят как есть — уже с ключами анкеты", () => {
    const taken = new AppError("CONFLICT", person.iinTaken, { fieldErrors: { ownIin: [person.iinTaken] }, source: "person" });
    expect(v2Failure(taken, "IP")).toBe(taken);
    const name = new AppError("VALIDATION", person.fullNameInvalid, { fieldErrors: { legalName: [person.fullNameInvalid] }, source: "person" });
    expect(v2Failure(name, "SELF_EMPLOYED")).toBe(name);
  });

  it("нет подтверждённой почты — общей ошибкой формы, текстом v2", () => {
    const e = new AppError("VALIDATION", reg.emailRequired, { reason: "EMAIL_REQUIRED" });
    expect(mapped(e, "IP")).toEqual({ code: "VALIDATION", message: t.errors.emailRequired, fields: null });
  });

  it("ФИО подписанта — у поля подписанта своей формы; ИИН подписанта — у ИИН директора", () => {
    const name = new AppError("VALIDATION", person.fullNameInvalid, { fieldErrors: { fullName: [person.fullNameInvalid] } });
    expect(mapped(name, "SELF_EMPLOYED").fields).toEqual({ legalName: [t.errors.selfEmployedName] });
    expect(mapped(name, "IP").fields).toEqual({ ownerName: [t.errors.ownerName] });
    expect(mapped(name, "TOO").fields).toEqual({ directorName: [t.errors.directorName] });
    expect(mapped(new AppError("VALIDATION", person.iinInvalid)).fields).toEqual({ directorIin: [t.errors.directorIin] });
  });

  it("общие отказы — текстами v2 без поля; неизвестное — как есть", () => {
    expect(mapped(new AppError("RATE_LIMITED", reg.tooMany))).toEqual({ code: "RATE_LIMITED", message: t.errors.tooMany, fields: null });
    expect(mapped(new AppError("CONFLICT", reg.partyExists)).message).toBe(t.errors.partyExists);
    expect(mapped(new AppError("VALIDATION", reg.signerRequired)).message).toBe(t.errors.signerRequired);
    const other = new AppError("UNAVAILABLE", ru.common.errors.generic);
    expect(v2Failure(other, "IP")).toBe(other);
    const crash = new Error("x");
    expect(v2Failure(crash, "IP")).toBe(crash);
  });
});

describe("refreshAfterFailure: страница обновляется после отказа отправки анкеты", () => {
  it("отказ (ошибка у поля ИИН) — router.refresh вызван, ответ тот же", async () => {
    const refresh = vi.fn();
    const fail = { ok: false as const, code: "VALIDATION" as const, error: "x", fieldErrors: { ownIin: ["занят"] } };
    expect(await refreshAfterFailure(async () => fail, refresh)("in")).toBe(fail);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("успех и уход (сессия истекла, нужно согласие) — без обновления", async () => {
    const refresh = vi.fn();
    expect(await refreshAfterFailure(async () => ({ ok: true as const, data: 1 }), refresh)("in")).toEqual({ ok: true, data: 1 });
    await refreshAfterFailure(async () => ({ ok: false as const, code: "UNAUTHENTICATED" as const, error: "x" }), refresh)("in");
    await refreshAfterFailure(async () => ({ ok: false as const, code: "CONSENT_REQUIRED" as const, error: "x" }), refresh)("in");
    expect(refresh).not.toHaveBeenCalled();
  });
});
