import { describe, expect, it } from "vitest";
import { testBin, testIin } from "@/seed/kz-id";
import { ru } from "@/i18n/ru";
import { executorRegistrationSchema } from "@/modules/identity";
import { answersSchema, errorsOf, firstInvalidStep, moduleInput, stepIssues, stepOfField, type Answers, type SubmittedAnswers } from "./schema";
import { initialAnswers } from "./steps";

const t = ru.app.masterRegister.errors;
const person = ru.identity.clientIdentity;
const OWN_IIN = testIin("910803", 3, 21);
const BIN = testBin("2101", 16);
const DIRECTOR_IIN = testIin("800215", 3, 41);

const base: Answers = { ...initialAnswers(), city: "Астана", yearsExperience: "7" };
const selfEmployed: Answers = { ...base, legalForm: "SELF_EMPLOYED", legalName: "Жумабаев Ерлан" };
const ip: Answers = { ...base, legalForm: "IP", legalName: "ИП «Дала»", ownerName: "Жумабаев Ерлан" };
const too: Answers = {
  ...base,
  legalForm: "TOO",
  legalName: "ТОО «Ағаш»",
  binIin: `${BIN.slice(0, 6)} ${BIN.slice(6)}`,
  directorName: "Тулегенов Бауыржан",
  directorIin: DIRECTOR_IIN,
};

/** Ошибки всей анкеты; `needsOwnIin` — у человека ещё нет ИИН личности (по умолчанию есть). */
const errors = (a: Answers, needsOwnIin = false) => errorsOf(stepIssues("check", a, needsOwnIin));

describe("анкета мастера: проверка по формам работы", () => {
  it.each([
    ["самозанятый", selfEmployed],
    ["ИП", ip],
    ["ТОО (БИН с пробелом)", too],
  ])("%s: верная анкета — без ошибок, открыт шаг проверки", (_name, a) => {
    expect(errors(a)).toEqual({});
    expect(firstInvalidStep(a, false)).toBe(3);
  });

  it("форма работы не выбрана — ошибка у группы, первый шаг", () => {
    expect(errors(base)).toMatchObject({ legalForm: t.legalForm });
    expect(firstInvalidStep(base, false)).toBe(0);
  });

  it("самозанятый: наименование — его ФИО полностью", () => {
    expect(errors({ ...selfEmployed, legalName: "Ерлан" })).toEqual({ legalName: t.selfEmployedName });
    // Пустое ФИО — про фамилию и имя, а не про «наименование»: у самозанятого его нет.
    expect(errors({ ...selfEmployed, legalName: " " })).toEqual({ legalName: t.selfEmployedName });
    expect(errors({ ...ip, legalName: " " })).toEqual({ legalName: t.legalName });
  });

  it("ИП: нужен владелец; БИН и директор не спрашиваются", () => {
    expect(errors({ ...ip, ownerName: "" })).toEqual({ ownerName: t.ownerName });
    expect(errors({ ...ip, binIin: "", directorIin: "" })).toEqual({});
  });

  it("ТОО: БИН, директор и его ИИН — пустые и неверные по-разному", () => {
    expect(errors({ ...too, binIin: "", directorName: "", directorIin: "" })).toEqual({
      binIin: t.binRequired,
      directorName: t.directorName,
      directorIin: t.directorIinRequired,
    });
    expect(errors({ ...too, binIin: "123456789012", directorIin: "123456789012" })).toEqual({ binIin: t.bin, directorIin: t.directorIin });
    // ИИН вместо БИН (и наоборот) не проходит.
    expect(errors({ ...too, binIin: DIRECTOR_IIN, directorIin: BIN })).toEqual({ binIin: t.bin, directorIin: t.directorIin });
  });

  it("шаг «где работаете»: город и опыт целым от 0 до 60 (района и адреса нет, ADR-016)", () => {
    expect(errors({ ...ip, city: " ", yearsExperience: "61" })).toEqual({
      city: t.city,
      yearsExperience: t.experience,
    });
    for (const bad of ["", "-1", "2,5", "семь"]) expect(errors({ ...ip, yearsExperience: bad })).toEqual({ yearsExperience: t.experience });
    expect(errors({ ...ip, yearsExperience: "0" })).toEqual({});
  });

  it("город — только название: телефон и ссылка в нём — ошибка у поля ещё до отправки", () => {
    for (const city of ["Алматы 8 701 234 56 78", "t.me/dala"]) expect(errors({ ...ip, city })).toEqual({ city: t.cityOnly });
    for (const city of ["Усть-Каменогорск", "Өскемен", "с. Жана-Арка"]) expect(errors({ ...ip, city })).toEqual({});
  });

  it("ошибки шага — только его полей, в порядке на экране", () => {
    const a = { ...too, legalName: "", binIin: "", city: "" };
    expect(stepIssues("name", a, false).map((i) => i.field)).toEqual(["legalName", "binIin"]);
    expect(stepIssues("place", a, false).map((i) => i.field)).toEqual(["city"]);
    expect(firstInvalidStep(a, false)).toBe(1);
  });

  it("свой ИИН (самозанятый и ИП): нужен, если ИИН личности ещё нет; пустой и неверный — по-разному", () => {
    for (const a of [selfEmployed, ip]) {
      expect(errors(a, true)).toEqual({ ownIin: person.iinRequired });
      expect(firstInvalidStep(a, true)).toBe(1);
      expect(errors({ ...a, ownIin: "123456789012" }, true)).toEqual({ ownIin: person.iinInvalid });
      expect(errors({ ...a, ownIin: `${OWN_IIN.slice(0, 6)} ${OWN_IIN.slice(6)}` }, true)).toEqual({});
      expect(firstInvalidStep({ ...a, ownIin: OWN_IIN }, true)).toBe(3);
    }
    // ИИН уже записан — поле не спрашивается, но введённое всё равно проверяется по формату.
    expect(errors(selfEmployed, false)).toEqual({});
    expect(errors({ ...selfEmployed, ownIin: "123" }, false)).toEqual({ ownIin: person.iinInvalid });
  });

  it("ТОО: свой ИИН не нужен и не проверяется — номер организации БИН, подписант — директор", () => {
    expect(errors(too, true)).toEqual({});
    expect(errors({ ...too, ownIin: "123" }, true)).toEqual({});
  });

  it("ошибка своего ИИН — на шаге названия, после наименования", () => {
    const a = { ...selfEmployed, legalName: "", ownIin: "" };
    expect(stepIssues("name", a, true).map((i) => i.field)).toEqual(["legalName", "ownIin"]);
  });

  it("поле → шаг", () => {
    expect(stepOfField("legalForm")).toBe("form");
    expect(stepOfField("directorIin")).toBe("name");
    expect(stepOfField("ownIin")).toBe("name");
    expect(stepOfField("yearsExperience")).toBe("place");
    expect(stepOfField("code")).toBeNull();
  });
});

describe("схема действия и схема модуля", () => {
  const parse = (a: Answers) => answersSchema.safeParse(a);

  it.each([
    ["самозанятый", selfEmployed],
    ["ИП", ip],
    ["ТОО", too],
  ])("%s: принятое схемой v2 принимает и модуль; номера без пробелов, лишние поля не уходят", (_name, a) => {
    const v2 = parse({ ...a, binIin: a.legalForm === "TOO" ? a.binIin : "лишнее" });
    expect(v2.success).toBe(true);
    if (!v2.success) return;
    const inModule = executorRegistrationSchema.safeParse(moduleInput(v2.data));
    expect(inModule.success).toBe(true);
    if (!inModule.success) return;
    expect(inModule.data.binIin).toBe(a.legalForm === "TOO" ? BIN : "");
    expect(inModule.data.yearsExperience).toBe(7);
    expect(inModule.data.signer.iin).toBe(a.legalForm === "TOO" ? DIRECTOR_IIN : null);
    expect(inModule.data.ownIin).toBeUndefined();
  });

  it("свой ИИН: схема действия не требует его (обязательность — в модуле), формат проверяет, если указан", () => {
    expect(parse(selfEmployed).success).toBe(true);
    const bad = parse({ ...ip, ownIin: "123456789012" });
    expect(bad.success).toBe(false);
    expect(Object.fromEntries((bad.error?.issues ?? []).map((i) => [i.path[0], i.message]))).toEqual({ ownIin: person.iinInvalid });
  });

  it.each([
    ["самозанятый", selfEmployed],
    ["ИП", ip],
  ])("%s: свой ИИН без пробелов уходит в модуль; модуль его принимает", (_name, a) => {
    const v2 = parse({ ...a, ownIin: `${OWN_IIN.slice(0, 6)} ${OWN_IIN.slice(6)}` });
    if (!v2.success) throw new Error("схема v2 отвергла верную анкету");
    expect(moduleInput(v2.data).ownIin).toBe(OWN_IIN);
    const inModule = executorRegistrationSchema.safeParse(moduleInput(v2.data));
    expect(inModule.success && inModule.data.ownIin).toBe(OWN_IIN);
  });

  it("ТОО: свой ИИН в модуль не уходит", () => {
    const v2 = parse({ ...too, ownIin: OWN_IIN });
    if (!v2.success) throw new Error("схема v2 отвергла верную анкету");
    expect(moduleInput(v2.data).ownIin).toBeUndefined();
    const inModule = executorRegistrationSchema.safeParse({ ...moduleInput(v2.data), ownIin: OWN_IIN });
    expect(inModule.success && inModule.data.ownIin).toBeUndefined();
  });

  it("ошибки схемы действия — у полей, текстами v2", () => {
    const res = parse({ ...too, binIin: "", legalForm: "OOO" as Answers["legalForm"] });
    expect(res.success).toBe(false);
    const fields = Object.fromEntries((res.error?.issues ?? []).map((i) => [i.path[0], i.message]));
    expect(fields).toMatchObject({ legalForm: t.legalForm });
  });

  it("всё, что отвергает модуль, отвергает и схема v2 (образцы)", () => {
    const samples: Answers[] = [
      { ...selfEmployed, legalName: "Ерлан" },
      { ...ip, ownerName: "Ерлан" },
      { ...too, binIin: "1" },
      { ...too, directorIin: "" },
      { ...too, directorName: "Ерлан" },
      { ...ip, city: "А" },
      { ...ip, yearsExperience: "61" },
      { ...ip, ownIin: "123456789012" },
      { ...selfEmployed, ownIin: "12345" },
    ];
    for (const a of samples) {
      // moduleInput не проверяет: неверный ИИН уходит в модуль как есть (только без пробелов).
      expect(executorRegistrationSchema.safeParse(moduleInput(a as SubmittedAnswers)).success, JSON.stringify(a)).toBe(false);
      expect(parse(a).success).toBe(false);
    }
  });
});
