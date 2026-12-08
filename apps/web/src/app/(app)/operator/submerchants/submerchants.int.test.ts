import { brand } from "@/config/brand";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { SUBMERCHANT_SHEET } from "@/modules/operator";
import { encryptPii } from "@/platform/crypto";
import { db } from "@/platform/db";
import { totpNow } from "../../../../../e2e-v2/totp";
import { makeClient, makeExecutor, makeOperator } from "../../../../../test/factories";
import { freshBrowser, setEnv } from "../../../../../test/factories/identity";
import { mirrorUser, signInAs } from "../../../../../test/factories/session";
import { identityFake } from "../../../../../test/stubs/identity";
import { readXlsx } from "../../../../../test/xlsx";
import SubmerchantsPage from "./page";
import { POST } from "./xlsx/route";

vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

const t = ru.app.operatorDeals.submerchants;
const IBAN = "KZ86125KZT5004100100";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

beforeEach(() => {
  freshBrowser();
  setEnv({ FEATURE_SUBMERCHANT_REGISTRY: "true" });
});
afterEach(() => setEnv({ FEATURE_SUBMERCHANT_REGISTRY: undefined }));

const post = (code: string) => POST(new Request("http://localhost/operator/submerchants/xlsx", { method: "POST", body: new URLSearchParams({ code }) }));
const render = async (params: Record<string, string> = {}) => renderToStaticMarkup((await SubmerchantsPage({ searchParams: Promise.resolve(params) })) as ReactElement);

async function digestOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (digest === undefined) throw e;
    return digest;
  }
}

/** Одобренный мастер с проверенными документами и счётом — в базе web и в подделке identity. */
async function approvedMaster() {
  const m = await makeExecutor({ legalName: "ИП Реестр" });
  await db.executorProfile.update({ where: { userId: m.id }, data: { kycStatus: "VERIFIED", payoutIbanEnc: encryptPii(IBAN), payoutIbanLast4: IBAN.slice(-4) } });
  await mirrorUser(m.id);
  return m;
}

/** Оператор: второй шаг входа пройден 10 минут назад (дольше окна requireRecentMfa), приложение подключено. */
async function operatorTenMinutesAgo() {
  const op = await makeOperator();
  await signInAs(op, undefined, { mfaVerifiedAt: new Date(Date.now() - 10 * 60_000) });
  return { op, secret: identityFake.enrollTotp(op.id) };
}

/** Верный сейчас код другой — заведомо неверный. */
const wrongCode = (secret: string) => (totpNow(secret) === "000000" ? "111111" : "000000");

describe("POST /operator/submerchants/xlsx", () => {
  it("оператор, второй фактор пройден 10 минут назад, верный код — файл xlsx вложением, без кэша", async () => {
    await approvedMaster();
    const { secret } = await operatorTenMinutesAgo();
    const res = await post(totpNow(secret));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(XLSX);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty" }).format(new Date());
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="${brand.slug}-submerchants-${date}.xlsx"`);
    const sheet = readXlsx(new Uint8Array(await res.arrayBuffer())).rows(SUBMERCHANT_SHEET);
    expect(sheet).toHaveLength(2);
    expect(sheet[1][1]).toBe("ИП Реестр");
    expect(sheet[1][10]).toBe(IBAN);
  });

  it("неверный код — 303 на экран с кодом ошибки и числом попыток; повтор того же кода — mfa_code_reused", async () => {
    await approvedMaster();
    const { secret } = await operatorTenMinutesAgo();
    const wrong = await post(wrongCode(secret));
    expect(wrong.status).toBe(303);
    expect(wrong.headers.get("location")).toBe("/operator/submerchants?error=mfa_wrong_code&left=4");

    const code = totpNow(secret);
    expect((await post(code)).status).toBe(200);
    const again = await post(code);
    expect(again.status).toBe(303);
    expect(again.headers.get("location")).toBe("/operator/submerchants?error=mfa_code_reused");
    expect(await db.auditEvent.count({ where: { action: "operator.submerchants.exported" } })).toBe(1);
  });

  it("код не из 6 цифр — 303 с code_format, identity не вызывается; «123 456» с пробелом принимается", async () => {
    const { secret } = await operatorTenMinutesAgo();
    const res = await post("12ab");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/operator/submerchants?error=code_format");
    expect(identityFake.calls.filter((c) => c.method === "verifySecondFactor")).toEqual([]);
    const code = totpNow(secret);
    expect((await post(`${code.slice(0, 3)} ${code.slice(3)}`)).status).toBe(200);
  });

  it("identity раскрыл не всех мастеров — 303 с registry_incomplete, файла и аудита выгрузки нет", async () => {
    await approvedMaster();
    const unknown = await makeExecutor({ legalName: "ИП Без identity" });
    await db.executorProfile.update({ where: { userId: unknown.id }, data: { kycStatus: "VERIFIED" } });
    const { secret } = await operatorTenMinutesAgo();
    const res = await post(totpNow(secret));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/operator/submerchants?error=registry_incomplete");
    expect(await db.auditEvent.count({ where: { action: "operator.submerchants.exported" } })).toBe(0);
  });

  it("identity недоступен — 303 с unavailable, а не JSON в окне браузера", async () => {
    await approvedMaster();
    const { secret } = await operatorTenMinutesAgo();
    for (let i = 0; i < 3; i += 1) identityFake.failNextUnavailable();
    const res = await post(totpNow(secret));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/operator/submerchants?error=unavailable");
  });

  it("без сессии — 401; покупатель и мастер — 403; флаг выключен — 404", async () => {
    expect((await post("123456")).status).toBe(401);
    await signInAs(await makeClient());
    expect((await post("123456")).status).toBe(403);
    freshBrowser();
    await signInAs(await makeExecutor());
    expect((await post("123456")).status).toBe(403);
    freshBrowser();
    const { secret } = await operatorTenMinutesAgo();
    setEnv({ FEATURE_SUBMERCHANT_REGISTRY: undefined });
    expect((await post(totpNow(secret))).status).toBe(404);
    expect(identityFake.calls.filter((c) => c.method === "verifySecondFactor" || c.method === "revealPartyDetails")).toEqual([]);
  });
});

describe("экран /operator/submerchants", () => {
  it("список: наименование, форма, последние 4 символа ИИН/БИН и IBAN; открытых номеров на экране нет", async () => {
    const m = await approvedMaster();
    await signInAs(await makeOperator());
    const html = await render();
    expect(html).toContain(t.title);
    expect(html).toContain("ИП Реестр");
    expect(html).toContain(t.last4("0100"));
    expect(html).toContain(t.download);
    const bin = identityFake.partyNumbersOf(m.id)?.binIin ?? "?";
    expect(html).toContain(t.last4(bin.slice(-4)));
    for (const value of [IBAN, bin]) expect(html).not.toContain(value);
    expect(identityFake.calls.filter((c) => c.method === "revealPartyDetails")).toEqual([]);
  });

  it("ошибка кода из адреса — текст из ru; пустой реестр — обучающий пустой экран без формы", async () => {
    await signInAs(await makeOperator());
    const html = await render({ error: "mfa_code_reused" });
    expect(html).toContain(t.empty.title);
    expect(html).not.toContain(t.download);
    await approvedMaster();
    expect(await render({ error: "mfa_code_reused" })).toContain(ru.identity.mfa.errors.reused);
    expect(await render({ error: "registry_incomplete" })).toContain(ru.operator.submerchants.incomplete);
  });

  it("под кнопкой — подсказка: новая выгрузка — со следующим кодом", async () => {
    await approvedMaster();
    await signInAs(await makeOperator());
    expect(await render()).toContain(t.nextCode);
  });

  it("флаг выключен — 404", async () => {
    await signInAs(await makeOperator());
    setEnv({ FEATURE_SUBMERCHANT_REGISTRY: undefined });
    expect(await digestOf(render())).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
  });
});
