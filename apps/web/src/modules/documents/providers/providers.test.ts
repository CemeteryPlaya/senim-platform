import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { resetEnvCache } from "@/platform/env";
import { logger } from "@/platform/logger";
import { fakeSigex, sigexCms, sigexItem, SIGEX_ISSUER, SIGEX_MOBILE_LINK } from "../../../../test/stubs/sigex";
import type { SignedCert, SigningContext } from "../signature";
import { setSigexClientForTests, sigexClient } from "./index";
import { mockSignatureProvider } from "./mock-signature";
import { createSigexProvider } from "./sigex";

const SHA = "a".repeat(64);
const IIN = "900101300123";

// Мок запечатывает ИИН ключом разработки (sealValue), а env() требует строку подключения к базе — в модульном тесте её нет.
beforeAll(() => {
  vi.stubEnv("DATABASE_URL", "postgresql://unit-test");
  resetEnvCache();
});
afterAll(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});
const signer = { userId: "u1", fullName: "Сапарова Айгерим", iin: IIN };
const DESC = "Договор подряда № Д-0014/2026";
const e = ru.documents.errors;

/** Контекст, который собирает signing.ts; мок его не использует. */
const context = (over: Partial<SigningContext> = {}): SigningContext => ({
  ensureRegistered: async () => ({ sigexDocumentId: "sxDoc", rejectedSignIds: [] }),
  replaceRegistration: () => Promise.reject(new Error("замена регистрации здесь не нужна")),
  sigexDocumentId: "sxDoc",
  rejectedSignIds: [],
  usedSignatures: [],
  signal: new AbortController().signal,
  ...over,
});

describe("mock-провайдер подписи", () => {
  it("подпись проходит проверку только для своего хэша, помнит способ и возвращает полный ИИН подписанта", async () => {
    const session = await mockSignatureProvider.startSigning({ documentId: "d1", description: DESC, sha256: SHA, method: "NCALAYER", signer }, context());
    const result = await mockSignatureProvider.getResult(session.sessionId, context());
    if (result.status !== "signed") throw new Error("ожидали подпись");
    expect(result.method).toBe("NCALAYER");
    expect(await mockSignatureProvider.verify({ cms: result.cms, sha256: SHA })).toMatchObject({ valid: true, certIin: IIN });
    expect(await mockSignatureProvider.verify({ cms: result.cms, sha256: "b".repeat(64) })).toMatchObject({ valid: false });
  });

  it("ИИН не лежит открытым ни в sessionId (уходит в браузер), ни в CMS (хранится в БД)", async () => {
    const session = await mockSignatureProvider.startSigning({ documentId: "d1", description: DESC, sha256: SHA, method: "EGOV_QR", signer }, context());
    const result = await mockSignatureProvider.getResult(session.sessionId, context());
    if (result.status !== "signed") throw new Error("ожидали подпись");
    const decoded = [Buffer.from(session.sessionId.split(".")[0], "base64url").toString("utf8"), Buffer.from(result.cms, "base64").toString("utf8")];
    for (const text of decoded) expect(text).not.toContain(IIN);
  });

  it("подделанный sessionId не даёт подписи", async () => {
    const session = await mockSignatureProvider.startSigning({ documentId: "d1", description: DESC, sha256: SHA, method: "EGOV_QR", signer }, context());
    const [body, mac] = session.sessionId.split(".");
    const forged = `${body.slice(0, -2)}AA.${mac}`;
    expect(await mockSignatureProvider.getResult(forged, context())).toEqual({ status: "failed", reason: "error" });
  });

  it("просроченная сессия — причина expired", async () => {
    const session = await mockSignatureProvider.startSigning({ documentId: "d1", description: DESC, sha256: SHA, method: "EGOV_QR", signer }, context());
    vi.useFakeTimers({ now: session.expiresAt.getTime() + 1 });
    try {
      expect(await mockSignatureProvider.getResult(session.sessionId, context())).toEqual({ status: "failed", reason: "expired" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("провайдер sigex", () => {
  const input = { documentId: "d1", description: DESC, sha256: SHA, method: "EGOV_QR" as const, signer };
  const OTHER_IIN = "850505400321";
  const stale = expect.objectContaining({ code: "VALIDATION", message: e.sessionStale });
  const make = () => {
    const sigex = fakeSigex();
    return { ...sigex, provider: createSigexProvider(sigex.client) };
  };
  afterEach(() => vi.restoreAllMocks());

  it("start registers and returns qr", async () => {
    const { client, provider } = make();
    const ensureRegistered = vi.fn(async () => ({ sigexDocumentId: "sxNew", rejectedSignIds: [] }));
    const ctx = context({ ensureRegistered, sigexDocumentId: null, expectedIin: IIN });
    const session = await provider.startSigning(input, ctx);
    expect(ensureRegistered).toHaveBeenCalledTimes(1);
    expect(session).toEqual({ sessionId: "sx1.sxNew.op.op1", method: "EGOV_QR", qrImage: "data:image/png;base64,iVBORw0KGgo=", mobileLink: SIGEX_MOBILE_LINK, expiresAt: expect.any(Date) });
    // В eGov Mobile подписант видит документ по номеру, а не внутренний id; бюджет времени — общий.
    expect(client.startEgovQr).toHaveBeenCalledWith({ sigexDocumentId: "sxNew", description: DESC }, ctx.signal);
  });

  it("QR с готовым префиксом data URL не получает второй", async () => {
    const { client, provider } = make();
    client.startEgovQr.mockResolvedValueOnce({ operationId: "op1", expiresAt: new Date(), qrPng: "data:image/png;base64,AAAA", mobileLink: "" });
    expect((await provider.startSigning(input, context({ expectedIin: IIN }))).qrImage).toBe("data:image/png;base64,AAAA");
  });

  it("start finds ready signature", async () => {
    const { client, state, provider } = make();
    state.signatures = [sigexItem(7, IIN)];
    expect(await provider.startSigning(input, context({ expectedIin: IIN }))).toMatchObject({ sessionId: "sx1.sxDoc.sign.7", ready: true });
    expect(client.startEgovQr).not.toHaveBeenCalled();
  });

  it("ready skips rejected and other iin", async () => {
    const { client, state, provider } = make();
    state.signatures = [sigexItem(5, IIN), sigexItem(6, OTHER_IIN), sigexItem(2 ** 31, IIN)];
    // Отвергнутые — из результата ensureRegistered (после возможной перерегистрации), а не из строки до неё.
    const ctx = context({ ensureRegistered: async () => ({ sigexDocumentId: "sxDoc", rejectedSignIds: [5] }), rejectedSignIds: [], expectedIin: IIN });
    const session = await provider.startSigning(input, ctx);
    expect(session).toMatchObject({ sessionId: "sx1.sxDoc.op.op1" });
    expect(session.ready).toBeUndefined();
    expect(client.startEgovQr).toHaveBeenCalledTimes(1);
  });

  it("ready skips signature already used by the other party", async () => {
    const { state, provider } = make();
    const used = sigexItem(7, IIN);
    const key = { certSerial: used.serialNumber, signedAt: new Date(used.tsp!.timeStamp) };
    state.signatures = [used];
    const ctx = context({ expectedIin: IIN, usedSignatures: [key] });
    expect(await provider.startSigning(input, ctx)).toMatchObject({ sessionId: "sx1.sxDoc.op.op1" });
    // Вторая, отдельная подпись тем же сертификатом — уже готовая.
    state.signatures = [used, sigexItem(8, IIN, { tsp: { timeStamp: used.tsp!.timeStamp + 1 } })];
    expect(await provider.startSigning(input, ctx)).toMatchObject({ sessionId: "sx1.sxDoc.sign.8", ready: true });
  });

  it("без ожидаемого ИИН готовая подпись не берётся", async () => {
    const { state, provider } = make();
    state.signatures = [sigexItem(7, "undefined")];
    expect((await provider.startSigning(input, context())).ready).toBeUndefined();
  });

  it("NCALayer — понятная ошибка, регистрация не тратится", async () => {
    const { provider } = make();
    const ensureRegistered = vi.fn();
    await expect(provider.startSigning({ ...input, method: "NCALAYER" }, context({ ensureRegistered }))).rejects.toMatchObject({ code: "VALIDATION", message: e.ncalayerUnavailable });
    expect(ensureRegistered).not.toHaveBeenCalled();
  });

  it("getResult maps operation states", async () => {
    const { client, state, sign, provider } = make();
    const get = () => provider.getResult("sx1.sxDoc.op.op1", context());
    expect(await get()).toEqual({ status: "pending" });
    for (const reason of ["canceled", "expired", "error"] as const) {
      state.operation = { status: "failed", reason };
      expect(await get()).toEqual({ status: "failed", reason });
    }
    expect(client.signatures).not.toHaveBeenCalled();
    state.signatures.push(sigexItem(6, OTHER_IIN));
    const item = sigexItem(7, IIN);
    sign(item);
    expect(await get()).toEqual({
      status: "signed",
      cms: sigexCms(item.userId),
      method: "EGOV_QR",
      signId: 7,
      cert: {
        subjectName: "САПАРОВА АЙГЕРИМ",
        serial: item.serialNumber,
        iin: IIN,
        issuer: SIGEX_ISSUER,
        validFrom: new Date(item.from),
        validUntil: new Date(item.until),
        signedAt: new Date(item.tsp!.timeStamp),
        ocspGood: true,
        hasTimestamp: true,
        organization: false,
      },
    });
    expect(client.operation).toHaveBeenLastCalledWith({ sigexDocumentId: "sxDoc", operationId: "op1" }, expect.any(AbortSignal));
  });

  it("операция завершена, а подписи в списке нет — отказ, CMS не запрашивается", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const { client, state, provider } = make();
    state.operation = { status: "signed", signId: 7 };
    expect(await provider.getResult("sx1.sxDoc.op.op1", context())).toEqual({ status: "failed", reason: "error" });
    expect(client.cms).not.toHaveBeenCalled();
  });

  it.each([
    ["пробелы вместо данных", " \n "],
    ["не base64", "MII*"],
    ["обрезанный base64", "MIIBC"],
    ["не DER SEQUENCE", Buffer.from("<html>").toString("base64")],
  ])("CMS не читается (%s) — отказ, в журнале только факт и длина", async (_name, cms) => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const { client, sign, provider } = make();
    sign(sigexItem(7, IIN));
    client.cms.mockResolvedValueOnce(cms);
    expect(await provider.getResult("sx1.sxDoc.op.op1", context())).toEqual({ status: "failed", reason: "error" });
    expect(error.mock.calls).toEqual([[expect.any(String), { sigexDocumentId: "sxDoc", signId: 7, length: cms.length }]]);
  });

  it("CMS с переводами строк принимается", async () => {
    const { client, sign, provider } = make();
    sign(sigexItem(7, IIN));
    const cms = `${sigexCms(IIN).replace(/(.{16})/g, "$1\r\n")}\n`;
    client.cms.mockResolvedValueOnce(cms);
    expect(await provider.getResult("sx1.sxDoc.op.op1", context())).toMatchObject({ status: "signed", cms });
  });

  it("signId вне int4 — отказ и запись в журнал", async () => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const { sign, provider } = make();
    sign(sigexItem(2 ** 31, IIN));
    expect(await provider.getResult("sx1.sxDoc.op.op1", context())).toEqual({ status: "failed", reason: "error" });
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("операция с уже отвергнутой подписью — сессия устарела", async () => {
    const { client, sign, provider } = make();
    sign(sigexItem(7, IIN));
    await expect(provider.getResult("sx1.sxDoc.op.op1", context({ rejectedSignIds: [7] }))).rejects.toEqual(stale);
    expect(client.cms).not.toHaveBeenCalled();
  });

  it("getResult sign session returns own signature", async () => {
    const { client, state, provider } = make();
    state.signatures = [sigexItem(7, IIN)];
    expect(await provider.getResult("sx1.sxDoc.sign.7", context({ expectedIin: IIN }))).toMatchObject({ status: "signed", signId: 7, cert: { iin: IIN } });
    expect(client.operation).not.toHaveBeenCalled();
  });

  it.each([
    ["getResult sign session of other iin is stale", OTHER_IIN, {}],
    ["getResult sign session without expected iin is stale", undefined, {}],
    ["getResult sign session in rejected list is stale", IIN, { rejectedSignIds: [7] }],
  ])("%s", async (_name, expectedIin, over) => {
    const { client, state, provider } = make();
    state.signatures = [sigexItem(7, IIN)];
    await expect(provider.getResult("sx1.sxDoc.sign.7", context({ expectedIin, ...over }))).rejects.toEqual(stale);
    expect(client.cms).not.toHaveBeenCalled();
  });

  it("getResult sign session of unknown signature is stale", async () => {
    await expect(make().provider.getResult("sx1.sxDoc.sign.8", context({ expectedIin: IIN }))).rejects.toEqual(stale);
  });

  it.each([
    ["getResult other document is stale", "sx1.sxOther.op.op1", "sxDoc"],
    ["getResult without registration is stale", "sx1.sxDoc.op.op1", null],
    ["foreign session format is stale", `eyJhIjoxfQ.${"a".repeat(64)}`, "sxDoc"],
  ])("%s", async (_name, sessionId, sigexDocumentId) => {
    const { client, sign, provider } = make();
    sign(sigexItem(7, IIN));
    await expect(provider.getResult(sessionId, context({ sigexDocumentId, expectedIin: IIN }))).rejects.toEqual(stale);
    expect(client.operation).not.toHaveBeenCalled();
    expect(client.signatures).not.toHaveBeenCalled();
  });

  /** Проверка подписи с такими полями сертификата в ответе SIGEX. */
  async function verified(over: Record<string, unknown>) {
    const { sign, provider } = make();
    sign(sigexItem(7, IIN, over));
    const result = await provider.getResult("sx1.sxDoc.op.op1", context());
    if (result.status !== "signed") throw new Error("ожидали подпись");
    return provider.verify({ cms: result.cms, sha256: SHA, cert: result.cert });
  }
  const T = Date.UTC(2026, 11, 1);

  it("verify ok returns name only", async () => {
    const result = await verified({ subjectStructure: [[{ oid: "2.5.4.3", value: `САПАРОВА АЙГЕРИМ IIN${IIN}` }]], from: T, until: T, tsp: { timeStamp: T } });
    expect(result).toEqual({ valid: true, certSubject: "САПАРОВА АЙГЕРИМ", certSerial: "4f".repeat(20), certIin: IIN, signedAt: new Date(T) });
  });

  it.each([
    ["verify rejects expired cert", { until: T - 1, tsp: { timeStamp: T } }, e.certInvalid],
    ["verify rejects not yet valid cert", { from: T + 1, tsp: { timeStamp: T } }, e.certInvalid],
    ["verify rejects ocsp not good", { ocsp: { certStatus: "revoked" } }, e.certInvalid],
    ["verify rejects missing ocsp", { ocsp: undefined }, e.certInvalid],
    ["verify rejects missing validity start", { from: null }, e.certInvalid],
    ["verify rejects missing validity end", { until: undefined }, e.certInvalid],
    ["verify rejects missing serial", { serialNumber: undefined }, e.certInvalid],
    ["verify rejects missing name", { subjectStructure: [] }, e.certInvalid],
    ["verify rejects missing tsp", { tsp: undefined }, e.noTimestamp],
    ["verify rejects unreadable tsp", { tsp: { timeStamp: "2026" } }, e.noTimestamp],
    ["verify rejects organization cert", { businessId: "BIN123456789012" }, e.organizationCert],
    ["verify rejects unknown cert owner kind", { businessId: undefined }, e.organizationCert],
  ])("%s", async (_name, over, reason) => {
    expect(await verified(over)).toEqual({ valid: false, reason });
  });

  it("verify rejects result without cert", async () => {
    expect(await make().provider.verify({ cms: "x", sha256: SHA })).toEqual({ valid: false, reason: e.signCheckFailed });
  });

  it("userId не «IIN + 12 цифр» — ИИН нет", async () => {
    const { sign, provider } = make();
    sign(sigexItem(7, `${IIN}0`));
    const result = await provider.getResult("sx1.sxDoc.op.op1", context());
    expect((result as { cert: SignedCert }).cert.iin).toBeUndefined();
  });
});

describe("клиент SIGEX для тестов", () => {
  afterEach(() => setSigexClientForTests(null));

  it("подменяется только при NODE_ENV=test", () => {
    const { client } = fakeSigex();
    setSigexClientForTests(client);
    expect(sigexClient()).toBe(client);
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(() => setSigexClientForTests(fakeSigex().client)).toThrow();
      expect(sigexClient()).toBe(client);
    } finally {
      vi.stubEnv("NODE_ENV", "test");
    }
  });
});
