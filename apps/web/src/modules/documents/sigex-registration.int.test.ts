import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import type { Actor } from "@/modules/audit";
import { db, transaction } from "@/platform/db";
import { logger } from "@/platform/logger";
import { makeDeal } from "../../../test/factories/deal";
import { latestDocument } from "../../../test/factories/documents";
import { createSigexClient, SigexError, type SigexClient } from "./providers/sigex-client";
import { ensureRegistered, rejectSigexSignature } from "./sigex-registration";

/** Ответ базы на COMMIT потерян: транзакция записана, а вызывающий получает ошибку соединения. */
const network = vi.hoisted(() => ({ loseNextCommitReply: false }));
vi.mock("@/platform/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/db")>();
  const lossy: typeof actual.transaction = async (fn) => {
    const result = await actual.transaction(fn);
    if (!network.loseNextCommitReply) return result;
    network.loseNextCommitReply = false;
    throw new Error("Connection terminated unexpectedly");
  };
  return { ...actual, transaction: lossy };
});

const t = ru.documents;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const ATTEMPT = "document.sigex.attempt";
const REGISTERED = "document.sigex.registered";
const REFUSED = "document.sigex.refused";

const conflict = (message: string) => expect.objectContaining({ code: "CONFLICT", message });
const PREPARING = conflict(t.errors.sigexPreparing);

let actor: Actor;
let doc: { id: string; dealId: string; sha256: string; number: string };
const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);

beforeEach(async () => {
  const f = await makeDeal();
  actor = { kind: "user", id: f.client.id, role: "CLIENT" };
  doc = await latestDocument(f.dealId, "CONTRACT");
  warn.mockClear();
  error.mockClear();
});
afterEach(() => expect.hasAssertions());

/** Поддельный SIGEX: register выдаёт sx1, sx2, …; uploadData отвечает хэшем документа. */
function fakeSigex() {
  let n = 0;
  const register = vi.fn<SigexClient["register"]>(async () => ({ sigexDocumentId: `sx${++n}` }));
  const uploadData = vi.fn<SigexClient["uploadData"]>(async () => ({ sha256: doc.sha256 }));
  const unused = () => Promise.reject(new Error("этот вызов SIGEX здесь не нужен"));
  const client: SigexClient = { register, uploadData, startEgovQr: unused, operation: unused, signatures: unused, cms: unused };
  return { client, register, uploadData };
}

const start = (client: SigexClient, pdf: Uint8Array = new Uint8Array([1, 2, 3]), signal = new AbortController().signal) =>
  ensureRegistered(doc.id, { client, pdf: async () => pdf, signal, actor });

const row = () =>
  db.document.findUniqueOrThrow({ where: { id: doc.id }, select: { sigexDocumentId: true, sigexRegisteredAt: true, sigexClaimAt: true, sigexRejectedSignIds: true } });
const setRow = (data: { sigexDocumentId?: string; sigexRegisteredAt?: Date; sigexClaimAt?: Date; sigexRejectedSignIds?: number[] }) =>
  db.document.update({ where: { id: doc.id }, data });
const auditOf = (action: string) => db.auditEvent.findMany({ where: { action, entityType: "document", entityId: doc.id }, orderBy: { seq: "asc" } });
const pastEvents = (action: string, count: number, entityId: string, createdAt?: Date) =>
  db.auditEvent.createMany({ data: Array.from({ length: count }, () => ({ actorRole: "SYSTEM", action, entityType: "document", entityId, createdAt })) });
/** Удавшиеся регистрации: у каждой в журнале есть и попытка. */
async function pastRegistrations(count: number, entityId: string, createdAt?: Date) {
  await pastEvents(ATTEMPT, count, entityId, createdAt);
  await pastEvents(REGISTERED, count, entityId, createdAt);
}
const ago = (ms: number) => new Date(Date.now() - ms);
/** Регистрация начата (id есть, PDF не загружен): когда она сделана, знает только журнал. */
async function begunAt(sigexDocumentId: string, createdAt: Date) {
  await setRow({ sigexDocumentId });
  await db.auditEvent.create({ data: { actorRole: "SYSTEM", action: REGISTERED, entityType: "document", entityId: doc.id, after: { sigexDocumentId }, createdAt } });
}

/** Обещание, которое тест завершает сам: держит вызов SIGEX «в полёте». */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("ensureRegistered: одна регистрация", () => {
  it("registers once for two parallel starts", async () => {
    const { client, register, uploadData } = fakeSigex();
    const results = await Promise.allSettled([start(client), start(client)]);
    expect(register).toHaveBeenCalledTimes(1);
    expect(uploadData).toHaveBeenCalledTimes(1);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    for (const r of results) {
      if (r.status === "fulfilled") expect(r.value).toEqual({ sigexDocumentId: "sx1", rejectedSignIds: [] });
      else expect(r.reason).toEqual(PREPARING);
    }
    expect(await row()).toEqual({ sigexDocumentId: "sx1", sigexRegisteredAt: expect.any(Date), sigexClaimAt: null, sigexRejectedSignIds: [] });
  });

  it("у SIGEX — вид и номер документа, срок хранения из настроек; аудит — в истории сделки", async () => {
    const { client, register, uploadData } = fakeSigex();
    const pdf = new Uint8Array([7, 7]);
    await start(client, pdf);
    const kind = t.kinds.CONTRACT;
    expect(register.mock.calls[0][0]).toEqual({ title: t.sigexTitle(kind, doc.number), description: t.sigexDescription(kind, doc.number), tempStorageMs: 14 * DAY });
    expect(uploadData.mock.calls[0][0]).toEqual({ sigexDocumentId: "sx1", pdf });
    expect(await auditOf(REGISTERED)).toEqual([expect.objectContaining({ after: { sigexDocumentId: "sx1" }, meta: null, scope: `deal:${doc.dealId}`, actorRole: "CLIENT" })]);
  });

  it("готовая регистрация возвращается без вызовов SIGEX, вместе с отвергнутыми подписями", async () => {
    await setRow({ sigexDocumentId: "old", sigexRegisteredAt: ago(12.5 * DAY), sigexRejectedSignIds: [5] });
    const { client, register, uploadData } = fakeSigex();
    expect(await start(client)).toEqual({ sigexDocumentId: "old", rejectedSignIds: [5] });
    expect(register).not.toHaveBeenCalled();
    expect(uploadData).not.toHaveBeenCalled();
  });

  it("expiring storage re-registers once", async () => {
    await setRow({ sigexDocumentId: "old", sigexRegisteredAt: ago(13.5 * DAY), sigexRejectedSignIds: [5] });
    const { client, register } = fakeSigex();
    await Promise.allSettled([start(client), start(client)]);
    expect(register).toHaveBeenCalledTimes(1);
    expect(await row()).toMatchObject({ sigexDocumentId: "sx1", sigexClaimAt: null, sigexRejectedSignIds: [] });
    expect(await auditOf("document.sigex.expired")).toEqual([expect.objectContaining({ before: { sigexDocumentId: "old" } })]);
  });
});

describe("ensureRegistered: захват", () => {
  it("claim held by other refuses", async () => {
    const claim = ago(5_000);
    await setRow({ sigexClaimAt: claim });
    const { client, register } = fakeSigex();
    await expect(start(client)).rejects.toEqual(PREPARING);
    expect(register).not.toHaveBeenCalled();
    expect((await row()).sigexClaimAt).toEqual(claim);
  });

  it("stale claim is taken", async () => {
    await setRow({ sigexClaimAt: ago(31_000) });
    const { client, register } = fakeSigex();
    expect((await start(client)).sigexDocumentId).toBe("sx1");
    expect(register).toHaveBeenCalledTimes(1);
  });

  it("register failure releases claim", async () => {
    const { client, register } = fakeSigex();
    register.mockRejectedValueOnce(new SigexError("unavailable"));
    await expect(start(client)).rejects.toEqual(new SigexError("unavailable"));
    expect(await row()).toMatchObject({ sigexDocumentId: null, sigexClaimAt: null });
    expect((await start(client)).sigexDocumentId).toBe("sx1");
  });

  it.each(["срок захвата", "вызывающий"])("вызовы SIGEX прерывает %s", async (who) => {
    const [budget, caller] = [new AbortController(), new AbortController()];
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(budget.signal);
    const { client, register, uploadData } = fakeSigex();
    const slow = deferred<{ sha256: string }>();
    uploadData.mockReturnValueOnce(slow.promise);
    const run = start(client, undefined, caller.signal);
    await vi.waitFor(() => expect(uploadData).toHaveBeenCalled());
    // Бюджет меньше захвата (30 с): свой вызов заканчивается раньше, чем захват могут перехватить.
    expect(timeout).toHaveBeenCalledWith(25_000);
    timeout.mockRestore();
    const signals = [register.mock.calls[0][1], uploadData.mock.calls[0][1]];
    expect(signals.map((x) => x.aborted)).toEqual([false, false]);
    (who === "вызывающий" ? caller : budget).abort();
    expect(signals.map((x) => x.aborted)).toEqual([true, true]);
    slow.resolve({ sha256: doc.sha256 });
    await run;
  });

  it("регистрацию закончил другой запрос между чтением и захватом — второй регистрации и загрузки нет", async () => {
    const { client, register, uploadData } = fakeSigex();
    let run!: Promise<PromiseSettledResult<unknown>[]>;
    await transaction(async (tx) => {
      // Счёт регистраций ждёт журнал: вызов уже прочитал документ, но ещё не взял захват.
      await tx.$executeRaw`LOCK TABLE "AuditEvent" IN ACCESS EXCLUSIVE MODE`;
      run = Promise.allSettled([start(client)]);
      await vi.waitFor(async () => {
        const [{ waiting }] = await db.$queryRaw<{ waiting: bigint }[]>`
          SELECT count(*) AS waiting FROM pg_locks WHERE NOT granted AND relation = '"AuditEvent"'::regclass`;
        expect(waiting).toBeGreaterThan(0n);
      });
      await tx.document.update({ where: { id: doc.id }, data: { sigexDocumentId: "other", sigexRegisteredAt: new Date() } });
    });
    expect(await run).toEqual([{ status: "rejected", reason: PREPARING }]);
    expect(register).not.toHaveBeenCalled();
    expect(uploadData).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ sigexDocumentId: "other", sigexClaimAt: null });
  });

  /** Первый вызов застрял в SIGEX дольше 30 с: в базе его захват «устарел», и второй вызов его перехватил. */
  async function overtake(second: SigexClient) {
    await setRow({ sigexClaimAt: ago(31_000) });
    const run = start(second);
    // Второй взял захват, когда дошёл до своего (задержанного) вызова SIGEX.
    await vi.waitFor(async () => expect((await row()).sigexClaimAt!.getTime()).toBeGreaterThan(Date.now() - 20_000));
    return { run, claim: (await row()).sigexClaimAt };
  }

  it("захват перехвачен во время register: поздний ответ не пишет id и не снимает чужой захват, регистрация учтена", async () => {
    const [a, b] = [fakeSigex(), fakeSigex()];
    const [slowA, slowB] = [deferred<{ sigexDocumentId: string }>(), deferred<{ sigexDocumentId: string }>()];
    a.register.mockReturnValueOnce(slowA.promise);
    b.register.mockReturnValueOnce(slowB.promise);
    const first = start(a.client);
    await vi.waitFor(() => expect(a.register).toHaveBeenCalled());
    const second = await overtake(b.client);

    slowA.resolve({ sigexDocumentId: "lateA" });
    await expect(first).rejects.toEqual(PREPARING);
    expect(await row()).toMatchObject({ sigexDocumentId: null, sigexRegisteredAt: null, sigexClaimAt: second.claim });
    expect(a.uploadData).not.toHaveBeenCalled();
    // Квота потрачена: событие есть, потеря видна в журнале.
    expect(await auditOf(REGISTERED)).toEqual([expect.objectContaining({ after: { sigexDocumentId: "lateA" }, meta: { lost: true } })]);
    expect(error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ documentId: doc.id, sigexDocumentId: "lateA" }));

    slowB.resolve({ sigexDocumentId: "fromB" });
    expect((await second.run).sigexDocumentId).toBe("fromB");
    expect(await row()).toMatchObject({ sigexDocumentId: "fromB", sigexRegisteredAt: expect.any(Date), sigexClaimAt: null });
  });

  it.each([
    ["принята", (d: ReturnType<typeof deferred<{ sha256: string }>>) => d.resolve({ sha256: doc.sha256 }), PREPARING],
    ["сбой", (d: ReturnType<typeof deferred<{ sha256: string }>>) => d.reject(new SigexError("timeout")), new SigexError("timeout")],
    ["отвергнута", (d: ReturnType<typeof deferred<{ sha256: string }>>) => d.reject(new SigexError("rejected")), PREPARING],
  ])("захват перехвачен во время загрузки (%s): чужие захват и регистрация не тронуты", async (_name, finish, expected) => {
    await setRow({ sigexDocumentId: "same" });
    const [a, b] = [fakeSigex(), fakeSigex()];
    const [slowA, slowB] = [deferred<{ sha256: string }>(), deferred<{ sha256: string }>()];
    a.uploadData.mockReturnValueOnce(slowA.promise);
    b.uploadData.mockReturnValueOnce(slowB.promise);
    const first = start(a.client);
    await vi.waitFor(() => expect(a.uploadData).toHaveBeenCalled());
    const second = await overtake(b.client);

    finish(slowA);
    await expect(first).rejects.toEqual(expected);
    expect(await row()).toMatchObject({ sigexDocumentId: "same", sigexRegisteredAt: null, sigexClaimAt: second.claim });
    expect(a.register).not.toHaveBeenCalled();

    slowB.resolve({ sha256: doc.sha256 });
    expect((await second.run).sigexDocumentId).toBe("same");
    expect(await auditOf("document.sigex.reset")).toEqual([]);
  });
});

describe("ensureRegistered: загрузка PDF", () => {
  it("upload failure keeps registration", async () => {
    const { client, register, uploadData } = fakeSigex();
    uploadData.mockRejectedValueOnce(new SigexError("timeout"));
    await expect(start(client)).rejects.toEqual(new SigexError("timeout"));
    expect(await row()).toMatchObject({ sigexDocumentId: "sx1", sigexRegisteredAt: null, sigexClaimAt: null });
    expect(await auditOf(REGISTERED)).toHaveLength(1);

    expect((await start(client)).sigexDocumentId).toBe("sx1");
    expect(register).toHaveBeenCalledTimes(1);
    expect(uploadData).toHaveBeenCalledTimes(2);
    expect((await row()).sigexRegisteredAt).toBeInstanceOf(Date);
  });

  it("дозагрузка на шестой день срок хранения не продлевает: он идёт от регистрации", async () => {
    const registeredAt = ago(6 * DAY);
    await begunAt("old", registeredAt);
    const { client, register } = fakeSigex();
    expect((await start(client)).sigexDocumentId).toBe("old");
    expect(register).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ sigexDocumentId: "old", sigexRegisteredAt: registeredAt, sigexClaimAt: null });
  });

  it("срок начатой регистрации вышел — PDF в неё не загружается, регистрация новая", async () => {
    await begunAt("old", ago(13.5 * DAY));
    const { client, register, uploadData } = fakeSigex();
    expect((await start(client)).sigexDocumentId).toBe("sx1");
    expect(register).toHaveBeenCalledTimes(1);
    expect(uploadData.mock.calls.map(([input]) => input.sigexDocumentId)).toEqual(["sx1"]);
    expect(await auditOf("document.sigex.expired")).toEqual([expect.objectContaining({ before: { sigexDocumentId: "old" } })]);
    expect((await row()).sigexRegisteredAt!.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("первая загрузка отвергнута — регистрация остаётся, новая в этом вызове не делается", async () => {
    const { client, register, uploadData } = fakeSigex();
    uploadData.mockRejectedValueOnce(new SigexError("rejected"));
    await expect(start(client)).rejects.toEqual(new SigexError("rejected"));
    expect(register).toHaveBeenCalledTimes(1);
    expect(await row()).toMatchObject({ sigexDocumentId: "sx1", sigexClaimAt: null });
    expect(await auditOf("document.sigex.reset")).toEqual([]);
  });

  it("rejected re-upload resets and re-registers", async () => {
    await setRow({ sigexDocumentId: "old", sigexRejectedSignIds: [5] });
    const { client, register, uploadData } = fakeSigex();
    uploadData.mockRejectedValueOnce(new SigexError("rejected", "Data already set for 010203400506", "r1"));
    expect(await start(client)).toEqual({ sigexDocumentId: "sx1", rejectedSignIds: [] });
    expect(register).toHaveBeenCalledTimes(1);
    expect(uploadData.mock.calls.map(([input]) => input.sigexDocumentId)).toEqual(["old", "sx1"]);
    expect(await row()).toEqual({ sigexDocumentId: "sx1", sigexRegisteredAt: expect.any(Date), sigexClaimAt: null, sigexRejectedSignIds: [] });
    // Текст SIGEX — только с маской ИИН.
    expect(await auditOf("document.sigex.reset")).toEqual([
      expect.objectContaining({ before: { sigexDocumentId: "old" }, meta: { reason: "Data already set for [скрыто]" } }),
    ]);
  });

  it("не больше одного сброса за вызов: отвергнута и загрузка новой регистрации — ошибка, второй регистрации нет", async () => {
    await setRow({ sigexDocumentId: "old" });
    const { client, register, uploadData } = fakeSigex();
    uploadData.mockRejectedValue(new SigexError("rejected"));
    await expect(start(client)).rejects.toEqual(new SigexError("rejected"));
    expect(register).toHaveBeenCalledTimes(1);
    expect(await auditOf("document.sigex.reset")).toHaveLength(1);
    expect(await row()).toMatchObject({ sigexDocumentId: "sx1", sigexRegisteredAt: null, sigexClaimAt: null });
  });

  it.each(["timeout", "unavailable"] as const)("дозагрузка не удалась (%s) — регистрация не сбрасывается", async (kind) => {
    await setRow({ sigexDocumentId: "old" });
    const { client, register, uploadData } = fakeSigex();
    uploadData.mockRejectedValueOnce(new SigexError(kind));
    await expect(start(client)).rejects.toEqual(new SigexError(kind));
    expect(register).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ sigexDocumentId: "old", sigexClaimAt: null });
  });

  it.each([401, 403, 408, 429])("дозагрузка отвергнута со статусом %i — дело не в регистрации: она цела", async (status) => {
    await setRow({ sigexDocumentId: "old" });
    const { client, register, uploadData } = fakeSigex();
    uploadData.mockRejectedValueOnce(new SigexError("rejected", "Access denied", "r1", status));
    await expect(start(client)).rejects.toMatchObject({ kind: "rejected", status });
    expect(register).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ sigexDocumentId: "old", sigexRegisteredAt: null, sigexClaimAt: null });
    expect(await auditOf("document.sigex.reset")).toEqual([]);
  });

  it("parallel re-upload after failure uploads once", async () => {
    await setRow({ sigexDocumentId: "old" });
    const { client, register, uploadData } = fakeSigex();
    const slow = deferred<{ sha256: string }>();
    uploadData.mockReturnValueOnce(slow.promise);
    const first = start(client);
    await vi.waitFor(() => expect(uploadData).toHaveBeenCalled());
    await expect(start(client)).rejects.toEqual(PREPARING);
    slow.resolve({ sha256: doc.sha256 });
    expect((await first).sigexDocumentId).toBe("old");
    expect(uploadData).toHaveBeenCalledTimes(1);
    expect(register).not.toHaveBeenCalled();
    expect(await auditOf("document.sigex.reset")).toEqual([]);
  });

  it("sha mismatch refuses and audits", async () => {
    const { client, uploadData } = fakeSigex();
    uploadData.mockResolvedValueOnce({ sha256: "0".repeat(64) });
    await expect(start(client)).rejects.toEqual(expect.objectContaining({ code: "UNAVAILABLE", message: t.errors.damaged }));
    expect(await row()).toMatchObject({ sigexDocumentId: "sx1", sigexRegisteredAt: null, sigexClaimAt: null });
    expect(await auditOf("document.sigex.mismatch")).toEqual([expect.objectContaining({ meta: { sigexDocumentId: "sx1", sha256: "0".repeat(64) } })]);
  });

  it("refuses oversize pdf before registering", async () => {
    const { client, register } = fakeSigex();
    const max = 5 * 1024 * 1024;
    await expect(start(client, new Uint8Array(max + 1))).rejects.toEqual(expect.objectContaining({ code: "VALIDATION", message: t.errors.sigexTooLarge }));
    expect(register).not.toHaveBeenCalled();
    expect((await start(client, new Uint8Array(max))).sigexDocumentId).toBe("sx1");
  });
});

describe("ensureRegistered: квота", () => {
  it("deal limit", async () => {
    await pastRegistrations(4, doc.id);
    const { client, register } = fakeSigex();
    await expect(start(client)).rejects.toEqual(conflict(t.errors.sigexLimit));
    expect(register).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ dealId: doc.dealId }));
    expect((await row()).sigexClaimAt).toBeNull();
    // Отказ по пределу — до захвата: устаревший чужой захват не взят.
    const claim = ago(31_000);
    await setRow({ sigexClaimAt: claim });
    await expect(start(client)).rejects.toEqual(conflict(t.errors.sigexLimit));
    expect((await row()).sigexClaimAt).toEqual(claim);
  });

  it("предел считает сделку за месяц по Алматы: чужие сделки и прошлый месяц не мешают", async () => {
    const almaty = new Date(Date.now() + 5 * 3_600_000);
    const monthStart = Date.UTC(almaty.getUTCFullYear(), almaty.getUTCMonth(), 1) - 5 * 3_600_000;
    await pastRegistrations(4, doc.id, new Date(monthStart - 1));
    await pastRegistrations(4, "document-of-another-deal");
    await pastRegistrations(3, doc.id, new Date(monthStart));
    const { client } = fakeSigex();
    expect((await start(client)).sigexDocumentId).toBe("sx1");
    // Это была четвёртая за месяц: истёкшая регистрация пятую не получит.
    await setRow({ sigexRegisteredAt: ago(13.5 * DAY) });
    await expect(start(client)).rejects.toEqual(conflict(t.errors.sigexLimit));
  });

  it("предел общий для всех версий и видов документов сделки", async () => {
    const { fileId, ...rest } = await db.document.findUniqueOrThrow({ where: { id: doc.id } });
    const file = await db.storedFile.findUniqueOrThrow({ where: { id: fileId } });
    const copy = await db.storedFile.create({ data: { ...file, id: undefined, storageKey: `${file.storageKey}-2` } });
    const old = await db.document.create({ data: { ...rest, id: undefined, version: 2, status: "SUPERSEDED", fileId: copy.id } });
    await pastRegistrations(4, old.id);
    const { client, register } = fakeSigex();
    await expect(start(client)).rejects.toEqual(conflict(t.errors.sigexLimit));
    expect(register).not.toHaveBeenCalled();
  });

  it("двойное нажатие на последней регистрации: идущая попытка — «готовится», а не предел", async () => {
    await pastRegistrations(3, doc.id);
    const { client, register } = fakeSigex();
    const slow = deferred<{ sigexDocumentId: string }>();
    register.mockReturnValueOnce(slow.promise);
    const first = start(client);
    await vi.waitFor(() => expect(register).toHaveBeenCalled());
    await expect(start(client)).rejects.toEqual(PREPARING);
    slow.resolve({ sigexDocumentId: "sx4" });
    expect((await first).sigexDocumentId).toBe("sx4");
  });

  it.each([
    ["регистрирует сейчас — «готовится»", () => ({ sigexClaimAt: new Date() }), { status: "rejected", reason: PREPARING }, 0],
    ["уже зарегистрировал — его регистрация", () => ({ sigexDocumentId: "other", sigexRegisteredAt: new Date() }), { status: "fulfilled", value: { sigexDocumentId: "other", rejectedSignIds: [] } }, 0],
    ["не смог загрузить PDF — дозагрузка в его регистрацию", () => ({ sigexDocumentId: "other" }), { status: "fulfilled", value: { sigexDocumentId: "other", rejectedSignIds: [] } }, 1],
    ["не дождался SIGEX — предел", () => ({}), { status: "rejected", reason: conflict(t.errors.sigexLimit) }, 0],
  ])("последнюю регистрацию занял параллельный запрос после чтения документа: %s", async (_name, state, expected, uploads) => {
    await pastRegistrations(3, doc.id);
    const { client, register, uploadData } = fakeSigex();
    let run!: Promise<PromiseSettledResult<unknown>[]>;
    await transaction(async (tx) => {
      // Счёт предела ждёт журнал: документ уже прочитан — без захвата и без регистрации.
      await tx.$executeRaw`LOCK TABLE "AuditEvent" IN ACCESS EXCLUSIVE MODE`;
      run = Promise.allSettled([start(client)]);
      await vi.waitFor(async () => {
        const [{ waiting }] = await db.$queryRaw<{ waiting: bigint }[]>`
          SELECT count(*) AS waiting FROM pg_locks WHERE NOT granted AND relation = '"AuditEvent"'::regclass`;
        expect(waiting).toBeGreaterThan(0n);
      });
      await tx.auditEvent.create({ data: { actorRole: "SYSTEM", action: ATTEMPT, entityType: "document", entityId: doc.id } });
      await tx.document.update({ where: { id: doc.id }, data: state() });
    });
    expect(await run).toEqual([expected]);
    expect(register).not.toHaveBeenCalled();
    expect(uploadData).toHaveBeenCalledTimes(uploads);
    // Предупреждение о пределе — только когда отказал действительно предел.
    expect(warn).toHaveBeenCalledTimes("reason" in expected && expected.reason !== PREPARING ? 1 : 0);
  });

  it("предел исчерпан — отвергнутая дозагрузка регистрацию не стирает; захват освобождён", async () => {
    await setRow({ sigexDocumentId: "old" });
    await pastRegistrations(4, doc.id);
    const { client, register, uploadData } = fakeSigex();
    uploadData.mockRejectedValueOnce(new SigexError("rejected"));
    await expect(start(client)).rejects.toEqual(conflict(t.errors.sigexLimit));
    expect(register).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ sigexDocumentId: "old", sigexClaimAt: null });
    expect(await auditOf("document.sigex.reset")).toEqual([]);
  });

  it("начатую регистрацию сбросил другой запрос, пока этот ждал захват, — предел проверяется и под захватом", async () => {
    await setRow({ sigexDocumentId: "old" });
    await pastRegistrations(4, doc.id);
    const { client, register, uploadData } = fakeSigex();
    let run!: Promise<PromiseSettledResult<unknown>[]>;
    await transaction(async (tx) => {
      await tx.document.update({ where: { id: doc.id }, data: { sigexDocumentId: null } });
      run = Promise.allSettled([start(client)]);
      await vi.waitFor(async () => {
        const blocked = await db.$queryRaw<unknown[]>`
          SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
        expect(blocked).toHaveLength(1);
      });
    });
    expect(await run).toEqual([{ status: "rejected", reason: conflict(t.errors.sigexLimit) }]);
    expect(register).not.toHaveBeenCalled();
    expect(uploadData).not.toHaveBeenCalled();
  });

  it("предел не мешает дозагрузке: регистрация уже потрачена", async () => {
    await setRow({ sigexDocumentId: "old" });
    await pastRegistrations(4, doc.id);
    expect((await start(fakeSigex().client)).sigexDocumentId).toBe("old");
  });

  it("quota warning from 32", async () => {
    await pastRegistrations(30, "document-of-another-deal");
    const { client } = fakeSigex();
    await start(client);
    expect(warn).not.toHaveBeenCalled();
    for (const n of [32, 33]) {
      await setRow({ sigexRegisteredAt: ago(13.5 * DAY) });
      await start(client);
      expect(warn.mock.calls.map(([m]) => m)).toContain(`SIGEX: использовано ${n} из 40 регистраций`);
    }
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("потерянная регистрация тоже предупреждает о квоте", async () => {
    await pastRegistrations(31, "document-of-another-deal");
    const { client, register } = fakeSigex();
    register.mockImplementationOnce(async () => {
      await setRow({ sigexClaimAt: new Date() }); // захват уже у другого запроса
      return { sigexDocumentId: "late" };
    });
    await expect(start(client)).rejects.toEqual(PREPARING);
    expect(warn.mock.calls.map(([m]) => m)).toContain("SIGEX: использовано 32 из 40 регистраций");
  });

  it("сбой базы при записи id — запись повторяется один раз, регистрация не теряется", async () => {
    const { client, register } = fakeSigex();
    let run!: ReturnType<typeof start>;
    await transaction(async (tx) => {
      register.mockImplementationOnce(async () => {
        await tx.$queryRaw`SELECT id FROM "Document" WHERE id = ${doc.id} FOR UPDATE`;
        return { sigexDocumentId: "sx1" };
      });
      run = start(client);
      // Запись id ждёт строку — обрываем её соединение, как при сбое базы.
      await vi.waitFor(async () => {
        const killed = await db.$queryRaw<{ ok: boolean }[]>`
          SELECT pg_terminate_backend(pid) AS ok FROM pg_stat_activity
          WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
        expect(killed).toEqual([{ ok: true }]);
      });
    });
    expect((await run).sigexDocumentId).toBe("sx1");
    expect(register).toHaveBeenCalledTimes(1);
    expect(await auditOf(REGISTERED)).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
  });

  it("ответ базы потерян после записи id — повтор видит запись: одна регистрация в учёте, подпись продолжается", async () => {
    const { client, register } = fakeSigex();
    register.mockImplementationOnce(async () => {
      network.loseNextCommitReply = true;
      return { sigexDocumentId: "sx1" };
    });
    expect((await start(client)).sigexDocumentId).toBe("sx1");
    expect(network.loseNextCommitReply).toBe(false);
    expect(await auditOf(REGISTERED)).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
  });

  it("ответ базы потерян после записи потерянной регистрации — в учёте она одна", async () => {
    const { client, register } = fakeSigex();
    register.mockImplementationOnce(async () => {
      await setRow({ sigexClaimAt: new Date() }); // захват уже у другого запроса
      network.loseNextCommitReply = true;
      return { sigexDocumentId: "late" };
    });
    await expect(start(client)).rejects.toEqual(PREPARING);
    expect(network.loseNextCommitReply).toBe(false);
    expect(await auditOf(REGISTERED)).toEqual([expect.objectContaining({ after: { sigexDocumentId: "late" }, meta: { lost: true } })]);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("id не записался в базу — регистрация потеряна и видна в журнале, захват освобождён", async () => {
    const { client, register } = fakeSigex();
    const broken = "sx\u0000"; // PostgreSQL не хранит нулевой байт: запись id падает
    register.mockResolvedValueOnce({ sigexDocumentId: broken });
    await expect(start(client)).rejects.toThrow();
    expect(error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ documentId: doc.id, sigexDocumentId: broken }));
    expect(await row()).toMatchObject({ sigexDocumentId: null, sigexClaimAt: null });
    // Попытка без исхода: в пределе и квоте она считается потраченной.
    expect([await auditOf(ATTEMPT), await auditOf(REGISTERED)].map((x) => x.length)).toEqual([1, 0]);
  });
});

describe("ensureRegistered: неясный исход register", () => {
  it("попытка записана до вызова SIGEX и остаётся в аудите, если register упал", async () => {
    const { client, register } = fakeSigex();
    register.mockImplementationOnce(async () => {
      expect(await auditOf(ATTEMPT)).toHaveLength(1);
      throw new SigexError("timeout", "ИИН 010203400506");
    });
    await expect(start(client)).rejects.toMatchObject({ kind: "timeout" });
    expect(await auditOf(ATTEMPT)).toEqual([expect.objectContaining({ scope: `deal:${doc.dealId}`, actorRole: "CLIENT" })]);
    expect(await auditOf(REFUSED)).toEqual([]);
    expect(error).toHaveBeenCalledWith(expect.any(String), { documentId: doc.id, dealId: doc.dealId, kind: "timeout", reason: "ИИН [скрыто]" });
  });

  it("время вызова уже вышло — SIGEX не вызывается, попытка в учёт не идёт, захват освобождён", async () => {
    const { client, register } = fakeSigex();
    await expect(start(client, undefined, AbortSignal.abort())).rejects.toEqual(new SigexError("timeout"));
    expect(register).not.toHaveBeenCalled();
    expect(await auditOf(ATTEMPT)).toEqual([]);
    expect(await row()).toMatchObject({ sigexDocumentId: null, sigexClaimAt: null });
  });

  it("отказ SIGEX не записался в аудит — вызывающий видит отказ, сбой в журнале, попытка остаётся в счёте", async () => {
    const { client, register } = fakeSigex();
    const refusal = new SigexError("rejected", "Bad title\u0000"); // нулевой байт jsonb не хранит: запись refused падает
    register.mockRejectedValueOnce(refusal);
    await expect(start(client)).rejects.toBe(refusal);
    expect([await auditOf(ATTEMPT), await auditOf(REFUSED)].map((x) => x.length)).toEqual([1, 0]);
    expect(error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ documentId: doc.id, dealId: doc.dealId }));
    expect((await row()).sigexClaimAt).toBeNull();
  });

  it("попытка не записалась — register не вызван", async () => {
    const { client, register } = fakeSigex();
    actor = { kind: "user", id: "\u0000", role: "CLIENT" }; // PostgreSQL не хранит нулевой байт: запись аудита падает
    await expect(start(client)).rejects.toThrow();
    expect(register).not.toHaveBeenCalled();
    expect((await row()).sigexClaimAt).toBeNull();
  });

  it.each(["timeout", "unavailable"] as const)("четыре %s подряд — пятый вызов даёт предел, register не вызван", async (kind) => {
    const { client, register } = fakeSigex();
    register.mockRejectedValue(new SigexError(kind));
    for (let i = 0; i < 4; i++) await expect(start(client)).rejects.toMatchObject({ kind });
    await expect(start(client)).rejects.toEqual(conflict(t.errors.sigexLimit));
    expect(register).toHaveBeenCalledTimes(4);
  });

  it("неясные складываются с регистрациями месяца; старше 24 часов — не мешают", async () => {
    await pastEvents(ATTEMPT, 4, doc.id, ago(24 * HOUR + 60_000));
    await pastRegistrations(2, doc.id);
    await pastEvents(ATTEMPT, 1, doc.id, ago(24 * HOUR - 60_000));
    const { client, register } = fakeSigex();
    register.mockRejectedValueOnce(new SigexError("timeout"));
    await expect(start(client)).rejects.toMatchObject({ kind: "timeout" });
    await expect(start(client)).rejects.toEqual(conflict(t.errors.sigexLimit));
    expect(register).toHaveBeenCalledTimes(1);
  });

  it("точный отказ SIGEX квоту не тратит: событие refused, в предел не входит", async () => {
    const { client, register } = fakeSigex();
    register.mockRejectedValue(new SigexError("rejected", "Bad title 010203400506"));
    for (let i = 0; i < 5; i++) await expect(start(client)).rejects.toMatchObject({ kind: "rejected" });
    expect(register).toHaveBeenCalledTimes(5);
    const refused = await auditOf(REFUSED);
    expect(refused).toHaveLength(5);
    expect(refused[0].meta).toEqual({ reason: "Bad title [скрыто]" });
    expect(error).not.toHaveBeenCalled();
  });

  /** Настоящий клиент поверх поддельного транспорта: SIGEX отвечает 200 без ожидаемых полей. */
  const malformed = () => createSigexClient(async () => ({ status: 200, body: "{}" }));

  it("register ответил 200 без documentId — попытка неясная, а не отказ", async () => {
    await expect(start(malformed())).rejects.toMatchObject({ kind: "unavailable" });
    expect(await auditOf(ATTEMPT)).toHaveLength(1);
    expect(await auditOf(REFUSED)).toEqual([]);
    expect(error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ documentId: doc.id, kind: "unavailable" }));
  });

  it("дозагрузка ответила 200 без sha256 — регистрация не сброшена", async () => {
    await setRow({ sigexDocumentId: "old" });
    await expect(start(malformed())).rejects.toMatchObject({ kind: "unavailable" });
    expect(await row()).toMatchObject({ sigexDocumentId: "old", sigexRegisteredAt: null, sigexClaimAt: null });
    expect(await auditOf("document.sigex.reset")).toEqual([]);
    expect(await auditOf(ATTEMPT)).toEqual([]);
  });

  it("неясные за месяц входят в предупреждение квоты, отказы — нет", async () => {
    await pastRegistrations(30, "document-of-another-deal");
    await pastEvents(ATTEMPT, 3, "document-of-another-deal");
    await pastEvents(REFUSED, 3, "document-of-another-deal");
    const { client, register } = fakeSigex();
    register.mockRejectedValueOnce(new SigexError("timeout"));
    await expect(start(client)).rejects.toMatchObject({ kind: "timeout" });
    expect(warn).not.toHaveBeenCalled();
    await start(client);
    expect(warn.mock.calls.map(([m]) => m)).toEqual(["SIGEX: использовано 32 из 40 регистраций"]);
  });
});

describe("rejectSigexSignature", () => {
  const reject = (sigexDocumentId: string) => rejectSigexSignature(doc.id, { sigexDocumentId, signId: 7, reason: "чужой ИИН 010203400506", actor });

  it("reject adds sign id once", async () => {
    const registeredAt = ago(DAY);
    await setRow({ sigexDocumentId: "sx1", sigexRegisteredAt: registeredAt });
    await Promise.all([reject("sx1"), reject("sx1")]);
    expect(await row()).toEqual({ sigexDocumentId: "sx1", sigexRegisteredAt: registeredAt, sigexClaimAt: null, sigexRejectedSignIds: [7] });
    expect(await auditOf("document.sigex.rejected")).toEqual([
      expect.objectContaining({ meta: { sigexDocumentId: "sx1", signId: 7, reason: "чужой ИИН [скрыто]" }, scope: `deal:${doc.dealId}` }),
    ]);
  });

  it("подпись прежней регистрации к новой не добавляется", async () => {
    await setRow({ sigexDocumentId: "sx2", sigexRegisteredAt: ago(DAY) });
    await reject("sx1");
    expect((await row()).sigexRejectedSignIds).toEqual([]);
    expect(await auditOf("document.sigex.rejected")).toEqual([]);
  });
});
