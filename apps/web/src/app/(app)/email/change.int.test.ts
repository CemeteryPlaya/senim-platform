import { isRedirectError } from "next/dist/client/components/redirect-error";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { getCurrentUser, getOwnContacts } from "@/modules/identity";
import type { ActionResult } from "@/platform/action";
import { db } from "@/platform/db";
import { makeClient } from "../../../../test/factories";
import { freshBrowser, setEnv } from "../../../../test/factories/identity";
import { signInAs } from "../../../../test/factories/session";
import { identityFake } from "../../../../test/stubs/identity";
import { requestEmailCodeAction, verifyEmailCodeAction } from "./actions";

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", async () => (await import("../../../../test/factories/identity")).nextHeadersMock);

const c = ru.app.profile.emailChange;
const OLD = "old@mail.kz";
const NEW = "new@mail.kz";
const CONTACTS = "/profile/contacts?email=changed";

beforeEach(() => {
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

/** Покупатель с подтверждённой почтой: тот же экран почты — смена адреса. */
async function verifiedBuyer() {
  const user = await makeClient();
  await db.user.update({ where: { id: user.id }, data: { email: OLD, emailVerifiedAt: new Date() } });
  await signInAs(user);
  return user;
}

async function codeFor(email: string): Promise<string> {
  const res = await run(requestEmailCodeAction({ email, next: "" }));
  if (!("ok" in res) || !res.ok || !res.data.shownCode) throw new Error(`код не выслан: ${JSON.stringify(res)}`);
  return res.data.shownCode;
}

describe("смена подтверждённой почты", () => {
  it("запрос кода на новый адрес: код выслан, прежняя почта остаётся подтверждённой и действующей", async () => {
    await verifiedBuyer();
    await codeFor(NEW);
    const user = (await getCurrentUser())!;
    expect(user.emailVerified).toBe(true);
    expect((await getOwnContacts(user)).email).toBe(OLD);
  });

  it("неверный код: ошибка у поля, прежняя почта подтверждена, барьер анкеты не возвращается", async () => {
    await verifiedBuyer();
    const code = await codeFor(NEW);
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await run(verifyEmailCodeAction({ code: wrong, email: NEW, next: "" }))).toMatchObject({ ok: false, fieldErrors: { code: expect.any(Array) } });
    const user = (await getCurrentUser())!;
    expect(user.emailVerified).toBe(true);
    expect((await getOwnContacts(user)).email).toBe(OLD);
  });

  it("верный код: новый адрес подтверждён, переход в контакты с признаком для тоста", async () => {
    await verifiedBuyer();
    const code = await codeFor(NEW);
    expect(await run(verifyEmailCodeAction({ code, email: NEW, next: "" }))).toEqual({ redirect: CONTACTS });
    const user = (await getCurrentUser())!;
    expect(user.emailVerified).toBe(true);
    expect((await getOwnContacts(user)).email).toBe(NEW);
  });

  it("тот же адрес, что уже подтверждён: ошибка у поля, код не выдан", async () => {
    await verifiedBuyer();
    const before = identityFake.calls.filter((x) => x.method === "requestEmailCode").length;
    const res = await run(requestEmailCodeAction({ email: OLD, next: "" }));
    expect(res).toMatchObject({ ok: false, fieldErrors: { email: [c.sameAddress] } });
    expect(identityFake.calls.filter((x) => x.method === "requestEmailCode").length).toBe(before + 1);
  });

  it("верный код с next (анкета мастера): возврат в next без тоста", async () => {
    await verifiedBuyer();
    const code = await codeFor(NEW);
    expect(await run(verifyEmailCodeAction({ code, email: NEW, next: "/register/executor?step=check" }))).toEqual({ redirect: "/register/executor?step=check" });
  });

  it("повтор того же кода из второй вкладки после смены — не ошибка: дальше, без тоста", async () => {
    await verifiedBuyer();
    const code = await codeFor(NEW);
    expect(await run(verifyEmailCodeAction({ code, email: NEW, next: "" }))).toEqual({ redirect: CONTACTS });
    expect(await run(verifyEmailCodeAction({ code, email: NEW, next: "" }))).toEqual({ redirect: "/profile/contacts" });
  });

  it("код устарел у подтверждённого, а подтверждённая почта — другая: отказ у поля, как прежде", async () => {
    await verifiedBuyer();
    const code = await codeFor(NEW);
    identityFake.now = () => new Date(Date.now() + 11 * 60_000);
    expect(await run(verifyEmailCodeAction({ code, email: NEW, next: "" }))).toMatchObject({ ok: false, fieldErrors: { code: [ru.app.login.email.errors.expired] } });
  });

  it("гость — UNAUTHENTICATED", async () => {
    expect(await run(requestEmailCodeAction({ email: NEW, next: "" }))).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
  });
});
