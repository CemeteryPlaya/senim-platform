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
import { nameAction } from "../welcome/actions";
import { requestEmailCodeAction, verifyEmailCodeAction } from "./actions";

// Шаг имени (подготовка) перерисовывает оболочку; экран почты — нет: он не шаг входа.
const h = vi.hoisted(() => ({ revalidated: [] as unknown[][] }));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }));
vi.mock("next/headers", async () => (await import("../../../../test/factories/identity")).nextHeadersMock);
// Переход из действия по умолчанию — новая запись в истории (push), а вне Next, как здесь, — replace: умолчание — как в браузере.
vi.mock("next/navigation", async (original) => {
  const real = await original<typeof import("next/navigation")>();
  return { ...real, redirect: (url: string, type = real.RedirectType.push) => real.redirect(url, type) };
});

const t = ru.app.onboarding.email;
const e = ru.app.login.email.errors;
const NEXT = "/deals/1";
const ADDRESS = "erlan@mail.kz";

beforeEach(() => {
  h.revalidated = [];
  freshBrowser({ "user-agent": "vitest" });
  setEnv({ SMS_PROVIDER: "mock" });
  identityFake.now = () => new Date();
});

async function run<T>(p: Promise<ActionResult<T>>): Promise<{ redirect: string } | ActionResult<T>> {
  try {
    return await p;
  } catch (err) {
    if (!isRedirectError(err)) throw err;
    return { redirect: err.digest.split(";")[2] };
  }
}

/** Как переход меняет историю браузера: `push` — новая запись, `replace` — на месте текущей. */
async function historyOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    if (isRedirectError(err)) return err.digest.split(";")[1];
    throw err;
  }
  return undefined;
}

const callsOf = (method: string) => identityFake.calls.filter((c) => c.method === method);

let serial = 0;

/** Новый номер, согласие и имя (по желанию — выбравший «Я мастер» на входе): человек без почты открыл экран почты. */
async function atEmail(role: "client" | "executor" | null = null) {
  serial += 1;
  const phone = `+7700000${String(8000 + serial).padStart(4, "0")}`;
  if (role) await run(chooseRoleAction({ role, next: "" }));
  await run(requestCodeAction({ phone }));
  await run(verifyCodeAction({ phone, code: FAKE_OTP_CODE, next: "" }));
  await run(grantConsentAction({ agreed: "on", version: CONSENT_DOCUMENTS.PD_PROCESSING.version }));
  await run(nameAction({ name: "Ерлан", next: "" }));
  const user = (await getCurrentUser())!;
  expect(user.emailVerified).toBe(false);
  h.revalidated = [];
  return user;
}

/** Запросить код и вернуть его (подделка identity с мок-провайдером писем отдаёт код в ответе). */
async function sentCode(email = ADDRESS): Promise<string> {
  const res = await run(requestEmailCodeAction({ email, next: "" }));
  if (!("ok" in res) || !res.ok || !res.data.shownCode) throw new Error(`код не выслан: ${JSON.stringify(res)}`);
  return res.data.shownCode;
}

const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

describe("requestEmailCodeAction", () => {
  it("код выслан: адрес для строки «Отправили код на …» (без пробелов, строчными) и код заглушки писем", async () => {
    await atEmail();
    const res = await run(requestEmailCodeAction({ email: "  Erlan@Mail.KZ ", next: "" }));
    expect(res).toEqual({ ok: true, data: { email: ADDRESS, shownCode: expect.stringMatching(/^\d{6}$/), alreadySent: false } });
    expect(callsOf("requestEmailCode").at(-1)?.request).toMatchObject({ email: ADDRESS });
  });

  it("пустой адрес — ошибка у поля, identity не вызывается", async () => {
    await atEmail();
    expect(await run(requestEmailCodeAction({ email: "  ", next: "" }))).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { email: [t.errors.required] },
    });
    expect(callsOf("requestEmailCode")).toHaveLength(0);
  });

  it("неверный адрес — ошибка у поля, identity не вызывается", async () => {
    await atEmail();
    expect(await run(requestEmailCodeAction({ email: "erlan@", next: "" }))).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { email: [e.invalid] },
    });
    expect(callsOf("requestEmailCode")).toHaveLength(0);
  });

  it("второй запрос в ту же минуту (перезагрузка на шаге кода) — не ошибка: «код уже отправлен», прежний код действует", async () => {
    await atEmail();
    const code = await sentCode();
    const res = await run(requestEmailCodeAction({ email: ` ${ADDRESS.toUpperCase()}`, next: "" }));
    expect(res).toEqual({ ok: true, data: { email: ADDRESS, shownCode: null, alreadySent: true } });
    // Второго кода нет: identity отказал, прежний код подтверждает почту.
    expect(await run(verifyEmailCodeAction({ code, email: ADDRESS, next: NEXT }))).toEqual({ redirect: NEXT });
  });

  it("в ту же минуту на другой адрес — ошибка у поля адреса «код отправлен на другой адрес», шага кода нет", async () => {
    await atEmail();
    await sentCode();
    expect(await run(requestEmailCodeAction({ email: "other@mail.kz", next: "" }))).toMatchObject({
      ok: false,
      code: "RATE_LIMITED",
      error: t.errors.otherAddress,
      fieldErrors: { email: [t.errors.otherAddress] },
    });
  });

  it("лимит в час — текст из ru", async () => {
    await atEmail();
    let now = Date.now();
    identityFake.now = () => new Date(now);
    for (let i = 0; i < 5; i += 1) {
      await sentCode();
      now += 61_000;
    }
    expect(await run(requestEmailCodeAction({ email: ADDRESS, next: "" }))).toMatchObject({ ok: false, code: "RATE_LIMITED", error: e.tooMany });
  });

  it("почта уже подтверждена в identity (отставшая проекция, другая вкладка) — не ошибка: дальше, как после кода", async () => {
    const user = await atEmail();
    const code = await sentCode();
    await run(verifyEmailCodeAction({ code, email: ADDRESS, next: "" }));
    // Проекция отстала: web снова считает почту неподтверждённой, identity — подтверждённой.
    await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } });
    identityFake.now = () => new Date(Date.now() + 61_000);

    expect(await run(requestEmailCodeAction({ email: ADDRESS, next: NEXT }))).toEqual({ redirect: NEXT });
    expect((await getCurrentUser())?.emailVerified).toBe(true);
  });

  it("без next — после отставшей проекции «Контакты» с тостом «Почта подтверждена»", async () => {
    const user = await atEmail();
    await run(verifyEmailCodeAction({ code: await sentCode(), email: ADDRESS, next: "" }));
    await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } });
    identityFake.now = () => new Date(Date.now() + 61_000);
    expect(await run(requestEmailCodeAction({ email: ADDRESS, next: "" }))).toEqual({ redirect: "/profile/contacts?email=verified" });
  });
});

describe("verifyEmailCodeAction", () => {
  it("верный код: почта подтверждена в проекции, переход на next; выбор роли не трогается (почта не шаг входа)", async () => {
    const user = await atEmail("executor");
    const code = await sentCode();
    expect(await run(verifyEmailCodeAction({ code: `${code.slice(0, 3)} ${code.slice(3)}`, email: ADDRESS, next: NEXT }))).toEqual({ redirect: NEXT });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerifiedAt).not.toBeNull();
    expect(identityFake.personOf(user.id)).toMatchObject({ email: ADDRESS, emailVerified: true });
    expect(deletedCookies.map((c) => c.name)).not.toContain(roleCookieName());
    expect(await recallRole()).toBe("EXECUTOR");
    expect(h.revalidated).toEqual([]);
  });

  it("первый ввод без next — «Контакты» с тостом «Почта подтверждена»; чужой next отбрасывается", async () => {
    await atEmail();
    expect(await run(verifyEmailCodeAction({ code: await sentCode(), email: ADDRESS, next: "https://evil.example/x" }))).toEqual({
      redirect: "/profile/contacts?email=verified",
    });
  });

  it("возврат в анкету мастера (next с параметрами) — как есть, без тоста", async () => {
    await atEmail("executor");
    const back = "/register/executor?step=check";
    expect(await run(verifyEmailCodeAction({ code: await sentCode(), email: ADDRESS, next: back }))).toEqual({ redirect: back });
  });

  it("неверный код — у поля, с числом оставшихся попыток", async () => {
    await atEmail();
    const code = await sentCode();
    expect(await run(verifyEmailCodeAction({ code: wrong(code), email: ADDRESS, next: "" }))).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { code: [e.wrongCode(4)] },
    });
  });

  it("код истёк — у поля «Код устарел»", async () => {
    await atEmail();
    const code = await sentCode();
    identityFake.now = () => new Date(Date.now() + 11 * 60_000);
    expect(await run(verifyEmailCodeAction({ code, email: ADDRESS, next: "" }))).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { code: [e.expired] },
    });
  });

  it("подтверждается ровно показанный адрес: код выдан на другой — «код устарел» у поля, почта не подтверждена", async () => {
    const user = await atEmail();
    const code = await sentCode();
    expect(await run(verifyEmailCodeAction({ code, email: "other@mail.kz", next: "" }))).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { code: [e.expired] },
    });
    expect(identityFake.personOf(user.id)).toMatchObject({ emailVerified: false });
    // Попытка не потрачена: верный адрес с тем же кодом подтверждает.
    expect(await run(verifyEmailCodeAction({ code, email: ADDRESS, next: NEXT }))).toEqual({ redirect: NEXT });
  });

  it("не 6 цифр — ошибка у поля без обращения к identity (попытка не тратится)", async () => {
    await atEmail();
    await sentCode();
    expect(await run(verifyEmailCodeAction({ code: "12 3", email: ADDRESS, next: "" }))).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { code: [e.codeFormat] },
    });
    expect(callsOf("verifyEmailCode")).toHaveLength(0);
  });

  it("после подтверждения экрана почты в истории нет — и по коду, и по повтору кода, и когда почта уже подтверждена", async () => {
    const user = await atEmail();
    const code = await sentCode();
    expect(await historyOf(verifyEmailCodeAction({ code, email: ADDRESS, next: NEXT }))).toBe("replace");
    expect(await historyOf(verifyEmailCodeAction({ code, email: ADDRESS, next: NEXT }))).toBe("replace");
    // Отставшая проекция: переход сразу с шага адреса.
    await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } });
    identityFake.now = () => new Date(Date.now() + 61_000);
    expect(await historyOf(requestEmailCodeAction({ email: ADDRESS, next: NEXT }))).toBe("replace");
  });

  it("повтор того же кода из второй вкладки — не ошибка: дальше в next", async () => {
    await atEmail();
    const code = await sentCode();
    expect(await run(verifyEmailCodeAction({ code, email: ADDRESS, next: NEXT }))).toEqual({ redirect: NEXT });
    expect(await run(verifyEmailCodeAction({ code, email: ADDRESS, next: NEXT }))).toEqual({ redirect: NEXT });
  });
});

describe("кто может", () => {
  it("гость — UNAUTHENTICATED", async () => {
    expect(await run(requestEmailCodeAction({ email: ADDRESS, next: "" }))).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    expect(await run(verifyEmailCodeAction({ code: "123456", email: ADDRESS, next: "" }))).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
  });

  it("оператор — FORBIDDEN, identity не вызывается (почта — у сторон сделки)", async () => {
    await signInAs(await makeOperator());
    expect(await run(requestEmailCodeAction({ email: ADDRESS, next: "" }))).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(callsOf("requestEmailCode")).toHaveLength(0);
  });
});
