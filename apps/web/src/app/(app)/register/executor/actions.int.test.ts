import { randomUUID } from "node:crypto";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testBin, testIin } from "@/seed/kz-id";
import { ru } from "@/i18n/ru";
import { CONSENT_DOCUMENTS } from "@/i18n/ru/consent";
import { getCurrentUser, projectPerson, sessionCookieName } from "@/modules/identity";
import type { ActionResult } from "@/platform/action";
import { decryptPii } from "@/platform/crypto";
import { db } from "@/platform/db";
import { makeExecutor } from "../../../../../test/factories";
import { cookieValue, deletedCookies, freshBrowser, setEnv } from "../../../../../test/factories/identity";
import { signInAs } from "../../../../../test/factories/session";
import { FAKE_OTP_CODE, identityFake } from "../../../../../test/stubs/identity";
import { grantConsentAction } from "../../consent/actions";
import { recallRole, roleCookieName } from "../../_shell/role-cookie";
import { chooseRoleAction, requestCodeAction, verifyCodeAction } from "../../login/actions";
import { requestEmailCodeAction, verifyEmailCodeAction } from "../../email/actions";
import { nameAction } from "../../welcome/actions";
import type { Answers } from "./_parts/schema";
import { initialAnswers } from "./_parts/steps";
import { forgetMasterChoiceAction, registerMasterAction } from "./actions";

const h = vi.hoisted(() => ({ revalidated: [] as unknown[][] }));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }));
vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);

const t = ru.app.masterRegister.errors;
const person = ru.identity.clientIdentity;
const IIN = testIin("910803", 3, 21);
const OTHER_IIN = testIin("880412", 3, 22);
const BIN = testBin("2101", 16);
const DIRECTOR_IIN = testIin("800215", 3, 41);
const STATUS = "/register/executor";

beforeEach(() => {
  h.revalidated = [];
  freshBrowser({ "user-agent": "vitest" });
  setEnv({ SMS_PROVIDER: "mock" });
});

afterEach(() => {
  delete process.env.LOG_LEVEL;
});

async function run<T>(p: Promise<ActionResult<T>>): Promise<{ redirect: string } | ActionResult<T>> {
  try {
    return await p;
  } catch (e) {
    if (!isRedirectError(e)) throw e;
    return { redirect: e.digest.split(";")[2] };
  }
}

/** Всё, что ушло в консоль (логгер пишет JSON-строки через console.*) с уровнем debug. */
function captureLogs() {
  process.env.LOG_LEVEL = "debug";
  const lines: string[] = [];
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" "))),
  );
  return { lines, stop: () => spies.forEach((s) => s.mockRestore()) };
}

/**
 * Новый человек: вход по номеру, согласие, имя; по умолчанию — ФИО с ИИН, записанные прямо в двойнике identity (как при
 * заключении оферты покупателем) с проекцией, и почта, подтверждённая кодом на экране почты: заказчик, готовый к анкете
 * мастера. `iin: null` — ИИН личности нет (его укажет анкета), `email: false` — почты нет.
 */
async function buyer(phone: string, { iin = IIN, email = true }: { iin?: string | null; email?: boolean } = {}) {
  await run(requestCodeAction({ phone }));
  await run(verifyCodeAction({ phone, code: FAKE_OTP_CODE, next: "" }));
  await run(grantConsentAction({ agreed: "on", version: CONSENT_DOCUMENTS.PD_PROCESSING.version }));
  await run(nameAction({ name: "Ерлан", next: "" }));
  const sessionToken = cookieValue(sessionCookieName());
  if (!sessionToken) throw new Error("нет сессии");
  if (iin !== null) {
    const res = await identityFake.client.recordPerson({ sessionToken, fullName: "Жумабаев Ерлан", iin, idempotencyKey: randomUUID() });
    if (!res.person) throw new Error("личность не записана");
    await projectPerson(res.person);
  }
  if (email) {
    const address = `master${phone.slice(-4)}@mail.kz`;
    const sent = await run(requestEmailCodeAction({ email: address, next: "" }));
    if (!("ok" in sent) || !sent.ok || !sent.data.shownCode) throw new Error(`код почты не выслан: ${JSON.stringify(sent)}`);
    await run(verifyEmailCodeAction({ code: sent.data.shownCode, email: address, next: "" }));
  }
  const user = (await getCurrentUser())!;
  expect(user.emailVerified).toBe(email);
  return user;
}

const base: Answers = { ...initialAnswers(), city: "Астана", yearsExperience: "7" };
const selfEmployed: Answers = { ...base, legalForm: "SELF_EMPLOYED", legalName: "Жумабаев Ерлан" };
const too: Answers = {
  ...base,
  legalForm: "TOO",
  legalName: "ТОО «Ағаш»",
  binIin: `${BIN.slice(0, 6)} ${BIN.slice(6)}`,
  directorName: "Тулегенов Бауыржан",
  directorIin: DIRECTOR_IIN,
};

const profiles = (userId: string) => db.executorProfile.findMany({ where: { userId } });
const registerCalls = () => identityFake.calls.filter((c) => c.method === "registerParty");

describe("registerMasterAction", () => {
  it("самозанятый: профиль на проверке по ИИН личности, роль мастера активна, дальше — экран статуса", async () => {
    const user = await buyer("+77000008601");
    expect(await run(registerMasterAction(selfEmployed))).toEqual({ redirect: STATUS });

    const [profile] = await profiles(user.id);
    expect(profile).toMatchObject({ status: "PENDING", legalForm: "SELF_EMPLOYED", legalName: "Жумабаев Ерлан", binIinLast4: IIN.slice(-4), city: "Астана", district: "", streetAddress: "", yearsExperience: 7 });
    expect((await getCurrentUser())?.role).toBe("EXECUTOR");
    // Оболочка перерисовывается с новой ролью.
    expect(h.revalidated).toContainEqual(["/(app)", "layout"]);
  });

  it("ТОО: БИН и ИИН директора без пробелов уходят в identity; в профиле — 4 цифры БИН", async () => {
    const user = await buyer("+77000008602");
    expect(await run(registerMasterAction(too))).toEqual({ redirect: STATUS });
    const [profile] = await profiles(user.id);
    expect(profile).toMatchObject({ legalForm: "TOO", binIinLast4: BIN.slice(-4), signerFullName: "Тулегенов Бауыржан" });
  });

  it("повторная отправка — тот же итог и одна заявка", async () => {
    const user = await buyer("+77000008603");
    const [first, second] = await Promise.all([run(registerMasterAction(selfEmployed)), run(registerMasterAction(selfEmployed))]);
    expect(first).toEqual({ redirect: STATUS });
    expect(second).toEqual({ redirect: STATUS });
    expect(await run(registerMasterAction(selfEmployed))).toEqual({ redirect: STATUS });
    expect(await profiles(user.id)).toHaveLength(1);
  });

  it("ошибки анкеты — у полей текстами v2, identity не вызывается", async () => {
    await buyer("+77000008604");
    const res = await run(registerMasterAction({ ...too, binIin: "", directorIin: "123", city: "", yearsExperience: "99" }));
    expect(res).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { binIin: [t.binRequired], directorIin: [t.directorIin], city: [t.city], yearsExperience: [t.experience] },
    });
    expect(registerCalls()).toHaveLength(0);
  });

  it("БИН уже у другого мастера — ошибка у поля БИН, номера в ответе нет", async () => {
    await buyer("+77000008605");
    expect(await run(registerMasterAction(too))).toEqual({ redirect: STATUS });

    freshBrowser({ "user-agent": "vitest" });
    const other = await buyer("+77000008606", { iin: OTHER_IIN });
    const res = await run(registerMasterAction({ ...too, directorIin: testIin("790101", 3, 7) }));
    expect(res).toMatchObject({ ok: false, code: "CONFLICT", error: t.binIinTaken, fieldErrors: { binIin: [t.binIinTaken] } });
    expect(JSON.stringify(res)).not.toContain(BIN);
    expect(await profiles(other.id)).toHaveLength(0);
  });

  it("повторная подача после отказа: тот же профиль снова на проверке, причина сброшена, данные новые", async () => {
    const user = await buyer("+77000008608");
    expect(await run(registerMasterAction(selfEmployed))).toEqual({ redirect: STATUS });
    const [first] = await profiles(user.id);
    await db.executorProfile.update({ where: { id: first.id }, data: { status: "REJECTED", rejectReason: "Опыт не подтверждён", reviewedAt: new Date() } });

    expect(await run(registerMasterAction({ ...selfEmployed, city: "Алматы", yearsExperience: "12" }))).toEqual({ redirect: STATUS });
    const again = await profiles(user.id);
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ id: first.id, status: "PENDING", rejectReason: null, reviewedAt: null, city: "Алматы", yearsExperience: 12 });
  });

  it("ошибся в ИИН: после отказа анкета с новым ИИН и ФИО меняет и личность, и реквизиты (ADR-021)", async () => {
    const user = await buyer("+77000008619");
    expect(await run(registerMasterAction(selfEmployed))).toEqual({ redirect: STATUS });
    // Пока анкета на проверке, повтор с другим ИИН ничего не меняет.
    expect(await run(registerMasterAction({ ...selfEmployed, ownIin: OTHER_IIN }))).toEqual({ redirect: STATUS });
    expect((await getCurrentUser())!.iinLast4).toBe(IIN.slice(-4));
    const [first] = await profiles(user.id);
    await db.executorProfile.update({ where: { id: first.id }, data: { status: "REJECTED", rejectReason: "ИИН не совпал", reviewedAt: new Date() } });

    expect(await run(registerMasterAction({ ...selfEmployed, legalName: "Жумабаев Ерлан Маратович", ownIin: OTHER_IIN }))).toEqual({ redirect: STATUS });
    expect(await getCurrentUser()).toMatchObject({ fullName: "Жумабаев Ерлан Маратович", iinLast4: OTHER_IIN.slice(-4) });
    expect((await profiles(user.id))[0]).toMatchObject({ id: first.id, status: "PENDING", binIinLast4: OTHER_IIN.slice(-4) });
  });

  it("гость — UNAUTHENTICATED", async () => {
    expect(await run(registerMasterAction(selfEmployed))).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
  });

  it("выбор «Я мастер» с входа забывается при отправке анкеты", async () => {
    await run(chooseRoleAction({ role: "executor", next: "" }));
    await buyer("+77000008609");
    expect(await recallRole()).toBe("EXECUTOR");
    expect(await run(registerMasterAction(selfEmployed))).toEqual({ redirect: STATUS });
    expect(deletedCookies.map((c) => c.name)).toContain(roleCookieName());
    expect(await recallRole()).toBeNull();
  });

  it("ИИН и БИН не попадают в журнал ни при успехе, ни при ошибке", async () => {
    await buyer("+77000008607");
    const logs = captureLogs();
    try {
      await run(registerMasterAction({ ...too, binIin: "123456789012" }));
      identityFake.failNextWithCode("some_unmapped_failure");
      await run(registerMasterAction(too));
      await run(registerMasterAction(too));
    } finally {
      logs.stop();
    }
    const all = logs.lines.join("\n");
    for (const secret of [BIN, DIRECTOR_IIN, BIN.slice(0, 6), DIRECTOR_IIN.slice(0, 6)]) expect(all, secret).not.toContain(secret);
  });
});

describe("registerMasterAction: почта и свой ИИН в анкете", () => {
  const OWN_IIN = testIin("870304", 3, 61);
  const bucket = (userId: string) => db.rateLimitBucket.findUnique({ where: { key: `registration:user:${userId}` } });

  it("без подтверждённой почты — общая ошибка «нужна почта», попытка лимита не потрачена, identity не вызывается", async () => {
    const user = await buyer("+77000008611", { email: false });
    const res = await run(registerMasterAction(selfEmployed));
    expect(res).toEqual({ ok: false, code: "VALIDATION", error: t.emailRequired });
    expect(await bucket(user.id)).toBeNull();
    expect(registerCalls()).toHaveLength(0);
    expect(await profiles(user.id)).toHaveLength(0);
  });

  it("самозанятый без ИИН личности: свой ИИН — в личность, профиль на проверке; полного ИИН нет ни в ответе, ни в аудите, ни в журнале", async () => {
    const user = await buyer("+77000008612", { iin: null });
    const logs = captureLogs();
    let res;
    try {
      res = await run(registerMasterAction({ ...selfEmployed, ownIin: `${OWN_IIN.slice(0, 6)} ${OWN_IIN.slice(6)}` }));
    } finally {
      logs.stop();
    }
    expect(res).toEqual({ redirect: STATUS });
    expect(JSON.stringify(res)).not.toContain(OWN_IIN.slice(0, 6));

    const [profile] = await profiles(user.id);
    expect(profile).toMatchObject({ status: "PENDING", legalForm: "SELF_EMPLOYED", binIinLast4: OWN_IIN.slice(-4) });
    expect(identityFake.personIinOf(user.id)).toBe(OWN_IIN);
    expect((await getCurrentUser())?.iinLast4).toBe(OWN_IIN.slice(-4));

    const audit = await db.auditEvent.findMany({ where: { action: "executor.registered" } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit.map((a) => [a.before, a.after, a.meta]))).not.toContain(OWN_IIN);
    const all = logs.lines.join("\n");
    for (const secret of [OWN_IIN, OWN_IIN.slice(0, 6)]) expect(all, secret).not.toContain(secret);
  });

  it("ИП без ИИН личности и без своего ИИН — ошибка у поля ownIin, попытка лимита не потрачена", async () => {
    const user = await buyer("+77000008613", { iin: null });
    const ip: Answers = { ...base, legalForm: "IP", legalName: "ИП «Дала»", ownerName: "Жумабаев Ерлан" };
    const res = await run(registerMasterAction(ip));
    expect(res).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { ownIin: [person.iinRequired] } });
    expect(await bucket(user.id)).toBeNull();
    expect(registerCalls()).toHaveLength(0);
  });

  it("свой ИИН неверного формата — ошибка у поля схемой действия, identity не вызывается", async () => {
    await buyer("+77000008614", { iin: null });
    const res = await run(registerMasterAction({ ...selfEmployed, ownIin: "123456789012" }));
    expect(res).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { ownIin: [person.iinInvalid] } });
    expect(identityFake.calls.filter((c) => c.method === "recordPerson")).toHaveLength(0);
  });

  it("свой ИИН уже в другом профиле — у поля ownIin (не у ИИН директора), номера в ответе нет", async () => {
    await buyer("+77000008615", { iin: OWN_IIN });
    freshBrowser({ "user-agent": "vitest" });
    const user = await buyer("+77000008616", { iin: null });

    const res = await run(registerMasterAction({ ...selfEmployed, ownIin: OWN_IIN }));

    expect(res).toEqual({ ok: false, code: "CONFLICT", error: person.iinTaken, fieldErrors: { ownIin: [person.iinTaken] } });
    expect(JSON.stringify(res)).not.toContain(OWN_IIN.slice(0, 6));
    expect(await profiles(user.id)).toHaveLength(0);
  });

  it("ИИН самозанятого уже номер чужой стороны (RegisterParty: «ИИН/БИН занят») — у поля ownIin, а не у скрытого БИН", async () => {
    const other = await makeExecutor();
    const taken = decryptPii((await db.executorProfile.findUniqueOrThrow({ where: { id: other.executor.id } })).binIinEnc!);
    await signInAs(other);
    freshBrowser({ "user-agent": "vitest" });
    const user = await buyer("+77000008618", { iin: taken });

    const res = await run(registerMasterAction(selfEmployed));

    expect(res).toEqual({ ok: false, code: "CONFLICT", error: t.binIinTaken, fieldErrors: { ownIin: [t.binIinTaken] } });
    expect(JSON.stringify(res)).not.toContain(taken.slice(0, 6));
    expect(await profiles(user.id)).toHaveLength(0);
  });

  it("ТОО свой ИИН не вводит: без ИИН личности анкета проходит", async () => {
    const user = await buyer("+77000008617", { iin: null });
    expect(await run(registerMasterAction(too))).toEqual({ redirect: STATUS });
    expect(await profiles(user.id)).toHaveLength(1);
    expect(identityFake.calls.filter((c) => c.method === "recordPerson")).toHaveLength(0);
  });
});

describe("forgetMasterChoiceAction: «Я хочу заказать мебель»", () => {
  it("выбор «Я мастер» забыт, оболочка перерисована, дальше — главная покупателя", async () => {
    await run(chooseRoleAction({ role: "executor", next: "" }));
    const user = await buyer("+77000008610");
    expect(await recallRole()).toBe("EXECUTOR");
    expect(await run(forgetMasterChoiceAction({}))).toEqual({ redirect: "/" });
    expect(await recallRole()).toBeNull();
    expect(h.revalidated).toContainEqual(["/(app)", "layout"]);
    expect(await profiles(user.id)).toHaveLength(0);
    expect((await getCurrentUser())?.role).toBe("CLIENT");
  });

  it("гость — UNAUTHENTICATED, выбор не тронут", async () => {
    await run(chooseRoleAction({ role: "executor", next: "" }));
    expect(await run(forgetMasterChoiceAction({}))).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    expect(await recallRole()).toBe("EXECUTOR");
  });
});
