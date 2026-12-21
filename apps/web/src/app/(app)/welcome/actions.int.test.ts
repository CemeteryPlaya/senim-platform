import { isRedirectError } from "next/dist/client/components/redirect-error";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { CONSENT_DOCUMENTS } from "@/i18n/ru/consent";
import { getCurrentUser } from "@/modules/identity";
import type { ActionResult } from "@/platform/action";
import { db } from "@/platform/db";
import { makeOperator } from "../../../../test/factories";
import { deletedCookies, freshBrowser, setEnv } from "../../../../test/factories/identity";
import { signInAs } from "../../../../test/factories/session";
import { FAKE_OTP_CODE, identityFake } from "../../../../test/stubs/identity";
import { recallRole, roleCookieName } from "../_shell/role-cookie";
import { grantConsentAction } from "../consent/actions";
import { chooseRoleAction, requestCodeAction, verifyCodeAction } from "../login/actions";
import { nameAction } from "./actions";

// Шаг имени меняет оболочку (сосредоточенная → с меню) и монограмму в шапке: действие просит перерисовать layout.
const h = vi.hoisted(() => ({ revalidated: [] as unknown[][] }));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }));
vi.mock("next/headers", async () => (await import("../../../../test/factories/identity")).nextHeadersMock);

const t = ru.app.onboarding.welcome;
const NEXT = "/deals/1";
/** 58 букв и эмодзи (2 кодовые единицы UTF-16) — ровно 60; ещё одна буква — 61 (та же строка, что в Go-тесте). */
const AT_60 = `${"а".repeat(58)}😀`;
const AT_61 = `${"а".repeat(59)}😀`;

beforeEach(() => {
  h.revalidated = [];
  freshBrowser({ "user-agent": "vitest" });
  setEnv({ SMS_PROVIDER: "mock" });
});

async function run<T>(p: Promise<ActionResult<T>>): Promise<{ redirect: string } | ActionResult<T>> {
  try {
    return await p;
  } catch (e) {
    if (!isRedirectError(e)) throw e;
    return { redirect: e.digest.split(";")[2] };
  }
}

const setNameCalls = () => identityFake.calls.filter((c) => c.method === "setDisplayName");

/** Вход новым номером и согласие (по желанию — с выбором роли на входе): человек на шаге имени. */
async function atName(phone: string, opts: { consent?: boolean; role?: "client" | "executor" } = {}) {
  if (opts.role) await run(chooseRoleAction({ role: opts.role, next: "" }));
  await run(requestCodeAction({ phone }));
  await run(verifyCodeAction({ phone, code: FAKE_OTP_CODE, next: "" }));
  if (opts.consent !== false) await run(grantConsentAction({ agreed: "on", version: CONSENT_DOCUMENTS.PD_PROCESSING.version }));
  return (await getCurrentUser())!;
}

describe("nameAction: шаг входа «Как к вам обращаться?»", () => {
  it("имя записывает identity (пробелы схлопнуты), в проекции — оно же; дальше next: почта и ФИО не шаги входа", async () => {
    const user = await atName("+77000007901");
    expect(user).toMatchObject({ displayName: null, fullName: null, emailVerified: false });

    expect(await run(nameAction({ name: "  Ерлан \t Ага ", next: NEXT }))).toEqual({ redirect: NEXT });

    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).displayName).toBe("Ерлан Ага");
    expect(await getCurrentUser()).toMatchObject({ displayName: "Ерлан Ага", fullName: null, iinLast4: null });
    expect(setNameCalls().at(-1)?.request).toMatchObject({ displayName: "Ерлан Ага" });
  });

  it("без next — дом покупателя; чужой next отбрасывается; оболочка перерисовывается", async () => {
    await atName("+77000007902");
    expect(await run(nameAction({ name: "Ерлан", next: "https://evil.example/x" }))).toEqual({ redirect: "/" });
    expect(h.revalidated).toContainEqual(["/(app)", "layout"]);
  });

  it("пустое имя — ошибка у поля, identity не вызывается", async () => {
    await atName("+77000007903");
    expect(await run(nameAction({ name: "  \t ", next: "" }))).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { name: [t.nameRequired] } });
    expect(setNameCalls()).toHaveLength(0);
  });

  it("граница 60/61 кодовых единиц UTF-16 с эмодзи: 60 — принято, 61 — ошибка у поля без вызова identity", async () => {
    const user = await atName("+77000007904");
    expect(await run(nameAction({ name: AT_61, next: "" }))).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { name: [t.nameInvalid] } });
    expect(setNameCalls()).toHaveLength(0);
    expect(await run(nameAction({ name: AT_60, next: "" }))).toEqual({ redirect: "/" });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).displayName).toBe(AT_60);
  });

  it("без букв и со скрытыми символами (смена направления текста) — ошибка у поля", async () => {
    await atName("+77000007905");
    for (const name of ["12345", "Ер‮лан", "Ерлан​"]) {
      expect(await run(nameAction({ name, next: "" })), JSON.stringify(name)).toMatchObject({ ok: false, fieldErrors: { name: [t.nameInvalid] } });
    }
    expect(setNameCalls()).toHaveLength(0);
  });

  it("отказ identity display_name_invalid — тот же текст у поля", async () => {
    await atName("+77000007906");
    identityFake.passNext(); // Authenticate (requireUser)
    identityFake.failNextWithCode("display_name_invalid");
    expect(await run(nameAction({ name: "Ерлан", next: "" }))).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { name: [t.nameInvalid] } });
  });

  it("выбравший «Я мастер» на входе — после имени анкета мастера; выбор живёт до отправки анкеты", async () => {
    await atName("+77000007907", { role: "executor" });
    expect(await recallRole()).toBe("EXECUTOR");
    expect(await run(nameAction({ name: "Ерлан", next: "" }))).toEqual({ redirect: "/register/executor" });
    expect(deletedCookies.map((c) => c.name)).not.toContain(roleCookieName());
    expect(await recallRole()).toBe("EXECUTOR");
  });

  it("выбравший «Заказать мебель» на входе — дом покупателя; выбор забыт", async () => {
    await atName("+77000007908", { role: "client" });
    expect(await recallRole()).toBe("CLIENT");
    expect(await run(nameAction({ name: "Ерлан", next: "" }))).toEqual({ redirect: "/" });
    expect(deletedCookies.map((c) => c.name)).toContain(roleCookieName());
    expect(await recallRole()).toBeNull();
  });

  it("без согласия — CONSENT_REQUIRED (форма уводит на согласие), identity имени не получает", async () => {
    await atName("+77000007909", { consent: false });
    expect(await run(nameAction({ name: "Ерлан", next: "" }))).toMatchObject({ ok: false, code: "CONSENT_REQUIRED" });
    expect(setNameCalls()).toHaveLength(0);
  });

  it("гость — UNAUTHENTICATED", async () => {
    expect(await run(nameAction({ name: "Ерлан", next: "" }))).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
  });

  it("сотрудник — FORBIDDEN, identity не вызывается (имя сотрудникам не задаётся)", async () => {
    await signInAs(await makeOperator());
    expect(await run(nameAction({ name: "Динара", next: "" }))).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(setNameCalls()).toHaveLength(0);
  });

  it("двойное нажатие — одно событие аудита (то же имя identity не пишет второй раз)", async () => {
    await atName("+77000007910");
    await Promise.allSettled([run(nameAction({ name: "Ерлан", next: "" })), run(nameAction({ name: "Ерлан", next: "" }))]);
    expect(identityFake.auditEvents.filter((e) => e.action === "user.display_name_changed")).toHaveLength(1);
  });
});

describe("nameAction: смена имени из «Моих данных» (change=1)", () => {
  it("новое имя сохраняется, возврат — в «Мои данные»; выбор роли не трогается", async () => {
    const user = await atName("+77000007911", { role: "executor" });
    await run(nameAction({ name: "Ерлан", next: "" }));

    expect(await run(nameAction({ name: "Ержан", change: "1", next: "" }))).toEqual({ redirect: "/profile/data" });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).displayName).toBe("Ержан");
    expect(await recallRole()).toBe("EXECUTOR");
    expect(h.revalidated).toContainEqual(["/(app)", "layout"]);
    expect(identityFake.auditEvents.filter((e) => e.action === "user.display_name_changed").map((e) => [e.before, e.after])).toEqual([
      [{ set: false }, { set: true }],
      [{ set: true }, { set: true }],
    ]);
  });

  it("ошибка — у поля, как на шаге входа", async () => {
    await atName("+77000007912");
    expect(await run(nameAction({ name: "", change: "1", next: "" }))).toMatchObject({ ok: false, fieldErrors: { name: [t.nameRequired] } });
  });
});
