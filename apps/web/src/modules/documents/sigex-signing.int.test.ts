import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { cancelDeal } from "@/modules/deal-core";
import { decryptPii } from "@/platform/crypto";
import { db, transaction } from "@/platform/db";
import { logger } from "@/platform/logger";
import { makeClient, makeExecutor } from "../../../test/factories";
import { makeDeal, type DealFixture } from "../../../test/factories/deal";
import { latestDocument, signTyped, useDocuments } from "../../../test/factories/documents";
import { freshBrowser, setEnv } from "../../../test/factories/identity";
import { identityFake } from "../../../test/stubs/identity";
import { fakeSigex, sigexCms, sigexItem, SIGEX_ISSUER, SIGEX_MOBILE_LINK } from "../../../test/stubs/sigex";
import { completeSigning, createContract, getDocumentPdf, startSigning, withdrawContract } from "./index";
import { originalPdfBytes } from "./original-pdf";
import { setSigexClientForTests } from "./providers";
import { SigexError } from "./providers/sigex-client";

vi.mock("next/headers", async () => (await import("../../../test/factories/identity")).nextHeadersMock);

const t = ru.documents.errors;
const refusal = (code: string, message: string) => expect.objectContaining({ code, message });
const STALE = refusal("VALIDATION", t.sessionStale);

let cleanup: () => Promise<void>;
let sigex: ReturnType<typeof fakeSigex>;
let f: DealFixture;
let id: string;
let clientIin: string;
let masterIin: string;
const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);

beforeAll(async () => {
  cleanup = await useDocuments();
  // Файлы mTLS не читаются: клиент поддельный; пути нужны только проверке env.
  setEnv({ SIGNATURE_PROVIDER: "sigex", SIGEX_TLS_CERT_FILE: "нет", SIGEX_TLS_KEY_FILE: "нет" });
});
afterAll(async () => {
  setSigexClientForTests(null);
  setEnv({ SIGNATURE_PROVIDER: "mock", SIGEX_TLS_CERT_FILE: undefined, SIGEX_TLS_KEY_FILE: undefined });
  await cleanup();
});
beforeEach(async () => {
  freshBrowser();
  sigex = fakeSigex();
  setSigexClientForTests(sigex.client);
  f = await makeDeal();
  ({ id } = await latestDocument(f.dealId, "CONTRACT"));
  clientIin = identityFake.personIinOf(f.client.id)!;
  masterIin = identityFake.partyNumbersOf(f.executor.id)!.binIin;
  warn.mockClear();
  error.mockClear();
});
afterEach(() => expect.hasAssertions());

const start = () => startSigning(f.client, id, "EGOV_QR");
const complete = (sessionId: string) => completeSigning(f.client, { documentId: id, sessionId });
const row = () => db.document.findUniqueOrThrow({ where: { id }, select: { sigexDocumentId: true, sigexRejectedSignIds: true } });
const auditOf = (action: string) => db.auditEvent.findMany({ where: { action, entityId: id }, orderBy: { seq: "asc" } });
const expectNoRegistration = async () => {
  expect(sigex.client.register).not.toHaveBeenCalled();
  expect(await auditOf("document.sigex.attempt")).toEqual([]);
};

describe("начать подпись", () => {
  it("PDF документа регистрируется, экрану — QR и ссылка; второе нажатие вторую регистрацию не тратит", async () => {
    const s = await start();
    expect(s).toMatchObject({ sessionId: "sx1.sx1.op.op1", provider: "sigex", mobileLink: SIGEX_MOBILE_LINK, qrImage: expect.stringMatching(/^data:image\/png;base64,/) });
    const original = await getDocumentPdf(f.client, id, "original");
    expect(Buffer.from(sigex.client.uploadData.mock.calls[0][0].pdf).equals(Buffer.from(original.bytes))).toBe(true);
    expect((await start()).sessionId).toBe("sx1.sx1.op.op2");
    expect(sigex.client.register).toHaveBeenCalledTimes(1);
  });

  it("no registration when signer iin missing", async () => {
    identityFake.reset();
    await expect(start()).rejects.toEqual(refusal("VALIDATION", t.signerIinMissing));
    await expectNoRegistration();
  });

  it("no registration when deal not signable", async () => {
    await cancelDeal(f.client, { dealId: f.dealId });
    await expect(start()).rejects.toEqual(refusal("CONFLICT", t.dealNotSignable));
    await expectNoRegistration();
  });

  it.each([
    ["сделку отменили", () => cancelDeal(f.client, { dealId: f.dealId }), t.dealNotSignable],
    ["документ заменили", () => transaction((tx) => withdrawContract(tx, f.dealId)), t.superseded],
    ["документ подписали все", () => db.document.update({ where: { id }, data: { status: "SIGNED" } }), t.alreadySigned],
  ])("%s, пока identity раскрывала ИИН, — регистрация не тратится", async (_name, change, message) => {
    const reveal = identityFake.client.revealPartyDetails.bind(identityFake.client);
    const spy = vi.spyOn(identityFake.client, "revealPartyDetails").mockImplementationOnce(async (...args) => {
      await change();
      return reveal(...args);
    });
    try {
      await expect(start()).rejects.toEqual(refusal("CONFLICT", message));
    } finally {
      spy.mockRestore();
    }
    await expectNoRegistration();
  });

  it("подменённый файл в хранилище не регистрируется", async () => {
    await db.document.update({ where: { id }, data: { sha256: "0".repeat(64) } });
    await expect(originalPdfBytes(id)).rejects.toEqual(refusal("UNAVAILABLE", t.damaged));
    await expect(start()).rejects.toEqual(refusal("UNAVAILABLE", t.damaged));
    await expectNoRegistration();
  });

  it("бюджет времени: «Начать» — 25 с, «Я подписал» — 15 с, один на все вызовы SIGEX", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const { sessionId } = await start();
      const own = timeout.mock.results[0].value;
      expect(timeout.mock.calls[0]).toEqual([25_000]);
      expect(sigex.client.signatures.mock.calls[0][1]).toBe(own);
      expect(sigex.client.startEgovQr.mock.calls[0][1]).toBe(own);
      timeout.mockClear();
      sigex.sign(sigexItem(7, clientIin));
      await complete(sessionId);
      expect(timeout.mock.calls).toEqual([[15_000]]);
      const { operation, signatures, cms } = sigex.client;
      for (const call of [operation, signatures, cms]) expect(call.mock.lastCall?.[1]).toBe(timeout.mock.results[0].value);
    } finally {
      timeout.mockRestore();
    }
  });
});

describe("подпись принята", () => {
  it("cms stored encrypted", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    await complete(sessionId);
    const saved = await db.signature.findFirstOrThrow({ where: { documentId: id } });
    const cms = sigexCms(`IIN${clientIin}`);
    expect(saved.signature).toMatch(/^v1\./);
    expect(saved.signature).not.toContain(cms);
    expect(decryptPii(saved.signature)).toBe(cms);
    expect(JSON.stringify(saved)).not.toContain(clientIin);
    expect(saved).toMatchObject({ party: "CLIENT", method: "EGOV_QR", certSubject: "САПАРОВА АЙГЕРИМ", certIinLast4: clientIin.slice(-4), verified: true, signedAt: new Date(sigex.state.signatures[0].tsp!.timeStamp) });
    // Подписанная копия собирается: лист подписей CMS не читает.
    expect((await getDocumentPdf(f.client, id)).bytes.length).toBeGreaterThan(0);
  });

  it("issuer in audit", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    await complete(sessionId);
    expect(await auditOf("document.signature.added")).toEqual([expect.objectContaining({ meta: { certIssuer: SIGEX_ISSUER } })]);
    const all = await db.auditEvent.findMany({ select: { before: true, after: true, meta: true } });
    expect(JSON.stringify(all)).not.toContain(clientIin);
  });

  it("double complete writes once", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    const results = await Promise.allSettled([complete(sessionId), complete(sessionId)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: refusal("CONFLICT", t.alreadySignedByYou) });
    expect(await db.signature.count({ where: { documentId: id } })).toBe(1);
    expect(await auditOf("document.signature.added")).toHaveLength(1);
    expect(await auditOf("document.sigex.rejected")).toEqual([]);
  });

  it("подписал, а вкладка закрылась: «Начать» находит готовую подпись, новый QR не нужен", async () => {
    await start();
    sigex.sign(sigexItem(7, clientIin));
    const again = await start();
    expect(again).toMatchObject({ sessionId: "sx1.sx1.sign.7", ready: true });
    expect(sigex.client.startEgovQr).toHaveBeenCalledTimes(1);
    expect(await complete(again.sessionId)).toEqual({ fullySigned: false });
    expect(await db.signature.count({ where: { documentId: id, party: "CLIENT" } })).toBe(1);
  });

  it("обе стороны подписали в одной регистрации — оферта подписана", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    await complete(sessionId);
    const master = await startSigning(f.executor, id, "EGOV_QR");
    expect(master.sessionId).toBe("sx1.sx1.op.op2");
    sigex.sign(sigexItem(8, masterIin));
    await completeSigning(f.executor, { documentId: id, sessionId: master.sessionId });
    await signTyped(f.client, id);
    expect(await signTyped(f.executor, id)).toEqual({ fullySigned: true });
    expect(sigex.client.register).toHaveBeenCalledTimes(1);
  });
});

describe("одна подпись — одна сторона", () => {
  const master = {
    start: () => startSigning(f.executor, id, "EGOV_QR"),
    complete: (sessionId: string) => completeSigning(f.executor, { documentId: id, sessionId }),
  };
  const ecpParties = async () => (await db.signature.findMany({ where: { documentId: id }, orderBy: { party: "asc" } })).map((s) => s.party);

  /** Покупатель и мастер — один человек с двумя аккаунтами: ИИН у обеих сторон один. */
  beforeEach(async () => {
    const [client, executor] = [await makeClient(), await makeExecutor()];
    const { iinEnc } = await db.user.findUniqueOrThrow({ where: { id: client.id } });
    await db.executorProfile.update({ where: { id: executor.executor.id }, data: { binIinEnc: iinEnc! } });
    f = await makeDeal({ client, executor });
    ({ id } = await latestDocument(f.dealId, "CONTRACT"));
    clientIin = identityFake.personIinOf(client.id);
    expect(identityFake.partyNumbersOf(executor.id)?.binIin).toBe(clientIin);
  });

  it.each(["sx1.sx1.sign.7", "sx1.sx1.op.op1"])("подпись покупателя за мастера не засчитывается: %s", async (reused) => {
    const { sessionId } = await start();
    // Метка с долями миллисекунды: база хранит целые, сравнение обязано это пережить.
    sigex.sign(sigexItem(7, clientIin, { tsp: { timeStamp: Date.now() + 0.7 } }));
    await complete(sessionId);

    const own = await master.start();
    expect(own.ready).toBeUndefined();
    expect(own).toMatchObject({ sessionId: "sx1.sx1.op.op2", qrImage: expect.any(String) });
    await expect(master.complete(reused)).rejects.toEqual(STALE);
    expect(await ecpParties()).toEqual(["CLIENT"]);
    // Подпись годная и принадлежит покупателю: отвергнутой не отмечается.
    expect((await row()).sigexRejectedSignIds).toEqual([]);
    expect(await auditOf("document.sigex.rejected")).toEqual([]);

    sigex.sign(sigexItem(8, clientIin));
    await master.complete(own.sessionId);
    expect(await ecpParties()).toEqual(["CLIENT", "EXECUTOR"]);
    await signTyped(f.client, id);
    expect(await signTyped(f.executor, id)).toEqual({ fullySigned: true });
  });

  it("обе стороны одновременно завершают одну подпись — записана одна", async () => {
    await start();
    sigex.sign(sigexItem(7, clientIin));
    const [a, b] = [await start(), await master.start()];
    expect([a.sessionId, b.sessionId]).toEqual(["sx1.sx1.sign.7", "sx1.sx1.sign.7"]);
    const results = await Promise.allSettled([complete(a.sessionId), master.complete(b.sessionId)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: STALE });
    expect(await ecpParties()).toHaveLength(1);
    expect((await row()).sigexRejectedSignIds).toEqual([]);
  });
});

describe("подпись отвергнута", () => {
  /** Ни подписи, ни новой регистрации; signId отмечен отвергнутым с причиной. */
  async function expectRejected(signId: number, reason: string) {
    expect(await db.signature.count()).toBe(0);
    expect(await row()).toEqual({ sigexDocumentId: "sx1", sigexRejectedSignIds: [signId] });
    expect(await auditOf("document.sigex.rejected")).toEqual([expect.objectContaining({ meta: { sigexDocumentId: "sx1", signId, reason } })]);
  }

  it("rejected signature is recorded and registration kept", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, masterIin));
    await expect(complete(sessionId)).rejects.toEqual(refusal("VALIDATION", t.otherSigner));
    await expectRejected(7, t.otherSigner);
    // Та же сессия ещё раз — устарела; «Начать» снова — та же регистрация, новый QR, и своя подпись проходит.
    await expect(complete(sessionId)).rejects.toEqual(STALE);
    const again = await start();
    expect(again.sessionId).toBe("sx1.sx1.op.op2");
    expect(sigex.client.register).toHaveBeenCalledTimes(1);
    sigex.sign(sigexItem(8, clientIin));
    expect(await complete(again.sessionId)).toEqual({ fullySigned: false });
  });

  it.each([
    ["сертификат истёк", { until: Date.now() - 60_000 }, t.certInvalid],
    ["сертификат отозван", { ocsp: { certStatus: "revoked" } }, t.certInvalid],
    ["нет метки времени", { tsp: undefined }, t.noTimestamp],
    ["ключ организации", { businessId: "BIN123456789012" }, t.organizationCert],
    ["ИИН не читается", { userId: "PAS1234" }, t.otherSigner],
  ])("%s", async (_name, over, reason) => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin, over));
    await expect(complete(sessionId)).rejects.toEqual(refusal("VALIDATION", reason));
    await expectRejected(7, reason);
  });

  it("два параллельных «Я подписал» с чужой подписью — одна отметка", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, masterIin));
    await Promise.allSettled([complete(sessionId), complete(sessionId)]);
    await expectRejected(7, t.otherSigner);
  });

  it("подпись отвергли, пока она проверялась, — не записывается", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    sigex.client.cms.mockImplementationOnce(async () => {
      await db.document.update({ where: { id }, data: { sigexRejectedSignIds: [7] } });
      return sigexCms("");
    });
    await expect(complete(sessionId)).rejects.toEqual(STALE);
    expect(await db.signature.count()).toBe(0);
  });

  it("signId вне int4 — понятный отказ и запись в журнал, а не сбой базы", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(2 ** 31, masterIin));
    await expect(complete(sessionId)).rejects.toEqual(refusal("VALIDATION", t.signCheckFailed));
    expect(error).toHaveBeenCalledWith(expect.stringContaining("signId"), expect.objectContaining({ signId: 2 ** 31 }));
    expect(await row()).toMatchObject({ sigexRejectedSignIds: [] });
  });
});

describe("чужая или устаревшая сессия ничего не трогает", () => {
  const untouched = async (before: Awaited<ReturnType<typeof row>>) => {
    expect(await db.signature.count()).toBe(0);
    expect(await row()).toEqual(before);
    expect(await auditOf("document.sigex.rejected")).toEqual([]);
    expect(sigex.client.register).toHaveBeenCalledTimes(1);
  };

  it("подделанный sign.<signId второй стороны>", async () => {
    await start();
    sigex.sign(sigexItem(7, masterIin));
    const before = await row();
    await expect(complete("sx1.sx1.sign.7")).rejects.toEqual(STALE);
    await untouched(before);
  });

  it("сессия прежней регистрации", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    await db.document.update({ where: { id }, data: { sigexDocumentId: "sxNew" } });
    const before = await row();
    await expect(complete(sessionId)).rejects.toEqual(STALE);
    await untouched(before);
  });

  it("регистрация не доведена до конца (sha256 не сверен) — подпись в ней не принимается", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    await db.document.update({ where: { id }, data: { sigexRegisteredAt: null } });
    await expect(complete(sessionId)).rejects.toEqual(STALE);
    expect(await db.signature.count()).toBe(0);
  });

  it("сессия другого документа той же сделки: новая версия оферты", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    await transaction((tx) => withdrawContract(tx, f.dealId));
    const next = await transaction((tx) => createContract(tx, f.dealId));
    await expect(complete(sessionId)).rejects.toEqual(refusal("CONFLICT", t.superseded));
    await expect(completeSigning(f.client, { documentId: next.documentId, sessionId })).rejects.toEqual(STALE);
    expect(await db.signature.count()).toBe(0);
  });
});

describe("документа у SIGEX больше нет: точный отказ на чтение подписей", () => {
  const gone = () => Promise.reject(new SigexError("rejected", `Document of ${clientIin} not found`, "req-1", 404));
  const resets = () => auditOf("document.sigex.reset");
  const pastRegistrations = (count: number) =>
    db.auditEvent.createMany({ data: Array.from({ length: count }, () => ["document.sigex.attempt", "document.sigex.registered"]).flat().map((action) => ({ actorRole: "SYSTEM" as const, action, entityType: "document", entityId: id })) });
  /** Регистрация готова с прошлого нажатия «Начать». */
  beforeEach(async () => void (await start()));

  it.each([200, 404])("HTTP %i с message: одна новая регистрация в том же вызове, человек сразу получает QR", async (status) => {
    await db.document.update({ where: { id }, data: { sigexRejectedSignIds: [5] } });
    sigex.client.signatures.mockRejectedValueOnce(new SigexError("rejected", `Document of ${clientIin} not found`, "req-1", status));
    expect((await start()).sessionId).toBe("sx1.sx2.op.op2");
    expect(sigex.client.register).toHaveBeenCalledTimes(2);
    expect(await db.document.findUniqueOrThrow({ where: { id } })).toMatchObject({ sigexDocumentId: "sx2", sigexRegisteredAt: expect.any(Date), sigexClaimAt: null, sigexRejectedSignIds: [] });
    // Текст SIGEX — только с маской ИИН.
    expect(await resets()).toEqual([expect.objectContaining({ before: { sigexDocumentId: "sx1" }, meta: { reason: "Document of [скрыто] not found" }, scope: `deal:${f.dealId}`, actorRole: "CLIENT" })]);
  });

  it("не больше одной за вызов: отказ и на новую регистрацию — ошибка, регистрация остаётся", async () => {
    sigex.client.signatures.mockClear().mockImplementation(gone);
    await expect(start()).rejects.toEqual(refusal("UNAVAILABLE", t.sigexRejected));
    expect(sigex.client.signatures.mock.calls.map(([input]) => input.sigexDocumentId)).toEqual(["sx1", "sx2"]);
    expect(sigex.client.register).toHaveBeenCalledTimes(2);
    expect(await resets()).toHaveLength(1);
    expect((await row()).sigexDocumentId).toBe("sx2");
  });

  it("регистрацию сделал этот же вызов — отказ её не сбрасывает", async () => {
    await db.document.update({ where: { id }, data: { sigexDocumentId: null, sigexRegisteredAt: null } });
    sigex.client.signatures.mockImplementation(gone);
    await expect(start()).rejects.toEqual(refusal("UNAVAILABLE", t.sigexRejected));
    expect(sigex.client.register).toHaveBeenCalledTimes(2);
    expect(await resets()).toEqual([]);
    expect((await row()).sigexDocumentId).toBe("sx2");
  });

  it.each([
    ["таймаут чтения подписей", "signatures", "timeout", undefined],
    ["сбой чтения подписей", "signatures", "unavailable", 503],
    ["чтение подписей: 401", "signatures", "rejected", 401],
    ["чтение подписей: 403", "signatures", "rejected", 403],
    ["чтение подписей: 429", "signatures", "rejected", 429],
    ["отказ в QR", "startEgovQr", "rejected", 404],
  ] as const)("%s — регистрация не сбрасывается", async (_name, call, kind, status) => {
    sigex.client[call].mockRejectedValueOnce(new SigexError(kind, "Access denied", "req-1", status));
    await expect(start()).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(sigex.client.register).toHaveBeenCalledTimes(1);
    expect(await resets()).toEqual([]);
    expect((await row()).sigexDocumentId).toBe("sx1");
  });

  it("предел сделки исчерпан — регистрация не стирается, ответ о пределе", async () => {
    await pastRegistrations(3);
    sigex.client.signatures.mockImplementationOnce(gone);
    await expect(start()).rejects.toEqual(refusal("CONFLICT", t.sigexLimit));
    expect(sigex.client.register).toHaveBeenCalledTimes(1);
    expect(await resets()).toEqual([]);
    expect(await db.document.findUniqueOrThrow({ where: { id } })).toMatchObject({ sigexDocumentId: "sx1", sigexRegisteredAt: expect.any(Date), sigexClaimAt: null });
  });

  it("новая регистрация не удалась — захват освобождён, следующее нажатие регистрирует", async () => {
    sigex.client.signatures.mockImplementationOnce(gone);
    sigex.client.register.mockRejectedValueOnce(new SigexError("unavailable"));
    await expect(start()).rejects.toEqual(refusal("UNAVAILABLE", t.sigexUnavailable));
    expect(await db.document.findUniqueOrThrow({ where: { id } })).toMatchObject({ sigexDocumentId: null, sigexRegisteredAt: null, sigexClaimAt: null });
    expect((await start()).sessionId).toBe("sx1.sx2.op.op2");
  });

  it.each([
    ["время захвата разное", false],
    ["время захвата совпало до миллисекунды: чужой захват не снимается", true],
  ])("два нажатия разом — один сброс и одна новая регистрация (%s)", async (_name, sameMoment) => {
    if (sameMoment) vi.useFakeTimers({ toFake: ["Date"], now: new Date() });
    onTestFinished(() => void vi.useRealTimers());
    let refused = 0;
    let bothRefused!: () => void;
    const both = new Promise<void>((resolve) => (bothRefused = resolve));
    sigex.client.signatures.mockImplementation(async ({ sigexDocumentId }) => {
      if (sigexDocumentId !== "sx1") return [];
      if (++refused === 2) bothRefused();
      await both;
      return gone();
    });
    const results = await Promise.allSettled([start(), start()]);
    expect(sigex.client.register).toHaveBeenCalledTimes(2);
    expect(await resets()).toHaveLength(1);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    for (const r of results) {
      if (r.status === "fulfilled") expect(r.value.sessionId).toMatch(/^sx1\.sx2\.op\./);
      else expect(r.reason).toEqual(refusal("CONFLICT", t.sigexPreparing));
    }
  });

  it.each([
    ["свободен", 0],
    ["исчерпан", 3],
  ])("регистрацию уже заменил другой запрос (предел %s) — берётся его, второй нет", async (_name, past) => {
    await pastRegistrations(past);
    sigex.client.signatures.mockImplementationOnce(async () => {
      await db.document.update({ where: { id }, data: { sigexDocumentId: "other", sigexRegisteredAt: new Date() } });
      return gone();
    });
    expect((await start()).sessionId).toBe("sx1.other.op.op2");
    expect(sigex.client.register).toHaveBeenCalledTimes(1);
    expect(await resets()).toEqual([]);
  });

  it("сделку отменили, пока SIGEX отвечал, — новая регистрация не тратится", async () => {
    sigex.client.signatures.mockImplementationOnce(async () => {
      await cancelDeal(f.client, { dealId: f.dealId });
      return gone();
    });
    await expect(start()).rejects.toEqual(refusal("CONFLICT", t.dealNotSignable));
    expect(sigex.client.register).toHaveBeenCalledTimes(1);
    expect(await resets()).toEqual([]);
  });

  it("подпись первой стороны остаётся; открытый QR второй стороны — «начните заново», и она подписывает в новой регистрации", async () => {
    const first = await start();
    sigex.sign(sigexItem(7, clientIin));
    await complete(first.sessionId);
    const masterStart = () => startSigning(f.executor, id, "EGOV_QR");
    const masterComplete = (sessionId: string) => completeSigning(f.executor, { documentId: id, sessionId });
    const open = await masterStart();

    sigex.state.signatures.length = 0;
    sigex.client.signatures.mockImplementationOnce(gone);
    const renewed = await masterStart();
    expect(renewed.sessionId).toMatch(/^sx1\.sx2\.op\./);
    await expect(masterComplete(open.sessionId)).rejects.toEqual(STALE);
    expect(await db.signature.findMany({ where: { documentId: id }, select: { party: true } })).toEqual([{ party: "CLIENT" }]);

    sigex.sign(sigexItem(8, masterIin));
    await masterComplete(renewed.sessionId);
    await signTyped(f.client, id);
    expect(await signTyped(f.executor, id)).toEqual({ fullySigned: true });
  });
});

describe("отказы SIGEX", () => {
  it("подпись записана, а ответ потерян: повтор при сбое SIGEX — «уже подписано», SIGEX не вызывается", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    await complete(sessionId);
    sigex.client.operation.mockClear().mockRejectedValue(new SigexError("unavailable"));
    await expect(complete(sessionId)).rejects.toEqual(refusal("CONFLICT", t.alreadySignedByYou));
    expect(sigex.client.operation).not.toHaveBeenCalled();
  });

  it("таймаут cms после списка подписей — ни подписи, ни отметки; повтор успешен", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    sigex.client.cms.mockRejectedValueOnce(new SigexError("timeout"));
    await expect(complete(sessionId)).rejects.toEqual(refusal("UNAVAILABLE", t.sigexUnavailable));
    expect(await db.signature.count()).toBe(0);
    expect((await row()).sigexRejectedSignIds).toEqual([]);
    expect(await complete(sessionId)).toEqual({ fullySigned: false });
    expect(await db.signature.count()).toBe(1);
  });

  it("CMS не читается — ни подписи, ни отметки отвергнутой", async () => {
    const { sessionId } = await start();
    sigex.sign(sigexItem(7, clientIin));
    sigex.client.cms.mockResolvedValueOnce("не base64");
    await expect(complete(sessionId)).rejects.toEqual(refusal("VALIDATION", t.signCheckFailed));
    expect(await db.signature.count()).toBe(0);
    expect((await row()).sigexRejectedSignIds).toEqual([]);
  });

  it.each([
    ["canceled", t.signCanceled],
    ["expired", t.signExpired],
    ["error", t.signCheckFailed],
  ] as const)("операция: %s", async (reason, message) => {
    const { sessionId } = await start();
    sigex.state.operation = { status: "failed", reason };
    await expect(complete(sessionId)).rejects.toEqual(refusal("VALIDATION", message));
    expect((await row()).sigexRejectedSignIds).toEqual([]);
  });

  it("операция ещё идёт — «подпись не получена»", async () => {
    const { sessionId } = await start();
    await expect(complete(sessionId)).rejects.toEqual(refusal("CONFLICT", t.pending));
  });

  it.each([
    ["timeout", t.sigexUnavailable, "UNAVAILABLE"],
    ["unavailable", t.sigexUnavailable, "UNAVAILABLE"],
    // Отказ в «Я подписал»: повтор в той же сессии не поможет — экран предлагает начать заново.
    ["rejected", t.sigexRejected, "VALIDATION"],
  ] as const)("SigexError %s: человеку — свой текст, requestID и причина — только в журнал, с маской ИИН", async (kind, message, completeCode) => {
    const { sessionId } = await start();
    const failure = () => Promise.reject(new SigexError(kind, `Bad signer ${clientIin}`, "req-42"));
    sigex.client.startEgovQr.mockImplementationOnce(failure);
    await expect(start()).rejects.toEqual(refusal("UNAVAILABLE", message));
    sigex.client.operation.mockImplementationOnce(failure);
    await expect(complete(sessionId)).rejects.toEqual(refusal(completeCode, message));
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenLastCalledWith(expect.any(String), { documentId: id, kind, requestID: "req-42", reason: "Bad signer [скрыто]" });
  });
});
