import { describe, expect, it, vi } from "vitest";
import { logger } from "@/platform/logger";
import { createSigexClient, isRegistrationUnusable, SigexError, type SigexClient, type SigexTransport } from "./sigex-client";

type Req = Parameters<SigexTransport>[0];
type Res = { status: number; body: string };

function fake(responses: (Res | Error)[]) {
  const calls: Req[] = [];
  const transport: SigexTransport = async (req) => {
    calls.push(req);
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, transport };
}
const ok = (obj: unknown): Res => ({ status: 200, body: JSON.stringify(obj) });
const signal = () => new AbortController().signal;
const item = (signId: number) => ({ signId, userId: "IIN900101300123", businessId: "", subjectStructure: [[{ oid: "2.5.4.3", value: "X" }]] });
const OID = "2.16.840.1.101.3.4.2.1";

async function rejects(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as SigexError;
  }
  throw new Error("expected rejection");
}

describe("sigex client", () => {
  it("register sends private settings and temp storage", async () => {
    const { calls, transport } = fake([ok({ documentId: "AbC123" })]);
    const r = await createSigexClient(transport).register({ title: "T", description: "D", tempStorageMs: 1000 }, signal());
    expect(r).toEqual({ sigexDocumentId: "AbC123" });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].path).toBe("/api");
    expect(calls[0].json).toEqual({
      title: "T",
      description: "D",
      signType: "cms",
      settings: { private: true, tempStorageAfterRegistration: 1000 },
    });
    expect(calls[0].json).not.toHaveProperty("signature");
    expect(calls[0].json).not.toHaveProperty("signaturesLimit");
    expect(calls[0].json).not.toHaveProperty("unique");
  });

  it("uploadData posts octet-stream and returns hex sha256", async () => {
    const digest = Buffer.alloc(32, 0xab).toString("base64");
    const { calls, transport } = fake([ok({ digests: { [OID]: digest } })]);
    const pdf = new Uint8Array([1, 2, 3]);
    const r = await createSigexClient(transport).uploadData({ sigexDocumentId: "AbC123", pdf }, signal());
    expect(r.sha256).toBe("ab".repeat(32));
    expect(calls[0].path).toBe("/api/AbC123/data");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].bytes).toBe(pdf);
  });

  it.each([
    ["register", {}, (c: SigexClient) => c.register({ title: "T", description: "D", tempStorageMs: 1000 }, signal())],
    ["uploadData без sha256", { digests: {} }, (c: SigexClient) => c.uploadData({ sigexDocumentId: "A", pdf: new Uint8Array([1]) }, signal())],
    ["uploadData с коротким sha256", { digests: { [OID]: "YQ==" } }, (c: SigexClient) => c.uploadData({ sigexDocumentId: "A", pdf: new Uint8Array([1]) }, signal())],
    ["startEgovQr", { operationId: "op1" }, (c: SigexClient) => c.startEgovQr({ sigexDocumentId: "A", description: "D" }, signal())],
    ["signatures", { signatures: "x" }, (c: SigexClient) => c.signatures({ sigexDocumentId: "A" }, signal())],
    ["cms", {}, (c: SigexClient) => c.cms({ sigexDocumentId: "A", signId: 1 }, signal())],
  ])("2xx without expected fields is unavailable, not retried: %s", async (_name, body, run) => {
    const { calls, transport } = fake([ok(body)]);
    const e = await rejects(run(createSigexClient(transport)));
    expect(e).toBeInstanceOf(SigexError);
    expect(e.kind).toBe("unavailable");
    expect(calls).toHaveLength(1);
  });

  it("startEgovQr maps fields", async () => {
    const { calls, transport } = fake([
      ok({ operationId: "op1", expireAt: 1_800_000_000_000, qrCode: "PNG", eGovMobileLaunchLink: "https://m.egov.kz/x" }),
    ]);
    const r = await createSigexClient(transport).startEgovQr({ sigexDocumentId: "AbC123", description: "Подпись" }, signal());
    expect(calls[0].path).toBe("/api/AbC123/egovQr");
    expect(calls[0].json).toEqual({ description: "Подпись", language: "ru" });
    expect(r).toEqual({ operationId: "op1", expiresAt: new Date(1_800_000_000_000), qrPng: "PNG", mobileLink: "https://m.egov.kz/x" });
  });

  it("operation maps every status", async () => {
    const cases: [unknown, unknown][] = [
      [{ status: "new" }, { status: "pending" }],
      [{ status: "meta" }, { status: "pending" }],
      [{ status: "data" }, { status: "pending" }],
      [{ status: "done", signId: 7 }, { status: "signed", signId: 7 }],
      [{ status: "canceled" }, { status: "failed", reason: "canceled" }],
      [{ status: "canceledFromEgov" }, { status: "failed", reason: "canceled" }],
      [{ status: "fail", errors: { sigex: "eGov signing operation expired" } }, { status: "failed", reason: "expired" }],
      [{ status: "fail", errors: { sigex: "other" } }, { status: "failed", reason: "error" }],
      [{ status: "fail" }, { status: "failed", reason: "error" }],
      [{ status: "weird" }, { status: "failed", reason: "error" }],
    ];
    for (const [body, want] of cases) {
      const { calls, transport } = fake([ok(body)]);
      const r = await createSigexClient(transport).operation({ sigexDocumentId: "AbC123", operationId: "op1" }, signal());
      expect(r).toEqual(want);
      expect(calls[0].path).toBe("/api/AbC123/egovOperation/op1");
      expect(calls[0].method).toBe("GET");
    }
  });

  it("message in 200 is an error", async () => {
    const { transport } = fake([ok({ message: "Access denied", requestID: 1 })]);
    const e = await rejects(createSigexClient(transport).register({ title: "T", description: "D", tempStorageMs: 1 }, signal()));
    expect(e.kind).toBe("rejected");
    expect(e.sigexMessage).toBe("Access denied");
    expect(e.requestId).toBe("1");
  });

  it("non-json body is unavailable", async () => {
    for (const body of ["<html>", ""]) {
      const { transport } = fake([{ status: 502, body }]);
      const e = await rejects(createSigexClient(transport).register({ title: "T", description: "D", tempStorageMs: 1 }, signal()));
      expect(e.kind).toBe("unavailable");
    }
  });

  it("abort is timeout", async () => {
    const err = Object.assign(new Error("aborted"), { name: "AbortError" });
    const { transport } = fake([err]);
    const e = await rejects(createSigexClient(transport).operation({ sigexDocumentId: "AbC123", operationId: "op1" }, signal()));
    expect(e.kind).toBe("timeout");
  });

  it("signatures follows lastSignId", async () => {
    const { calls, transport } = fake([ok({ signatures: [item(1)] }), ok({ signatures: [item(2)] }), ok({ signatures: [] })]);
    const r = await createSigexClient(transport).signatures({ sigexDocumentId: "AbC123" }, signal());
    expect(r.map((s) => s.signId)).toEqual([1, 2]);
    expect(calls[0].path).toBe("/api/AbC123");
    expect(calls[1].path).toBe("/api/AbC123?lastSignId=1");
  });

  it("signatures stops after 5 pages", async () => {
    let n = 0;
    const calls: Req[] = [];
    const transport: SigexTransport = async (req) => {
      calls.push(req);
      n += 1;
      return ok({ signatures: [item(n)] });
    };
    const r = await createSigexClient(transport).signatures({ sigexDocumentId: "AbC123" }, signal());
    expect(calls).toHaveLength(5);
    expect(r).toHaveLength(5);
  });

  it("cms requests signFormat 0", async () => {
    const { calls, transport } = fake([ok({ signature: "MIIabc" })]);
    const r = await createSigexClient(transport).cms({ sigexDocumentId: "AbC123", signId: 7 }, signal());
    expect(r).toBe("MIIabc");
    expect(calls[0].path).toBe("/api/AbC123/signature/7?signFormat=0");
  });

  it("get retries once", async () => {
    const g = fake([{ status: 502, body: "<html>" }, ok({ signature: "MII" })]);
    const r = await createSigexClient(g.transport).cms({ sigexDocumentId: "AbC123", signId: 7 }, signal());
    expect(r).toBe("MII");
    expect(g.calls).toHaveLength(2);

    const p = fake([{ status: 502, body: "<html>" }, ok({ documentId: "x" })]);
    const e = await rejects(createSigexClient(p.transport).register({ title: "T", description: "D", tempStorageMs: 1 }, signal()));
    expect(e.kind).toBe("unavailable");
    expect(p.calls).toHaveLength(1);
  });

  it("get does not retry after the signal expired", async () => {
    const ac = new AbortController();
    const calls: Req[] = [];
    const transport: SigexTransport = async (req) => {
      calls.push(req);
      ac.abort();
      return { status: 502, body: "" };
    };
    const e = await rejects(createSigexClient(transport).cms({ sigexDocumentId: "AbC123", signId: 7 }, ac.signal));
    expect(e.kind).toBe("unavailable");
    expect(calls).toHaveLength(1);
  });
  it("does not log iin digits from message, keeps sigexMessage and Error.message clean", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    try {
      const { transport } = fake([ok({ message: "bad user 900101300123 denied", requestID: 5 })]);
      const e = await rejects(createSigexClient(transport).register({ title: "T", description: "D", tempStorageMs: 1 }, signal()));
      expect(e.sigexMessage).toBe("bad user 900101300123 denied");
      expect(e.message).not.toMatch(/\d{12}/);
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/\d{12}/);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("non-string message is rejected without sigexMessage", async () => {
    const { transport } = fake([ok({ message: { a: 1 }, requestID: 2 })]);
    const e = await rejects(createSigexClient(transport).register({ title: "T", description: "D", tempStorageMs: 1 }, signal()));
    expect(e.kind).toBe("rejected");
    expect(e.sigexMessage).toBeUndefined();
  });

  it("4xx json without message is rejected and GET is not retried", async () => {
    const { calls, transport } = fake([{ status: 404, body: JSON.stringify({ x: 1 }) }]);
    const e = await rejects(createSigexClient(transport).cms({ sigexDocumentId: "AbC123", signId: 7 }, signal()));
    expect(e.kind).toBe("rejected");
    expect(calls).toHaveLength(1);
  });

  it("5xx with message is unavailable, keeps sigexMessage and requestId, logs masked", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const body = JSON.stringify({ message: "Internal error 900101300123", requestID: 7 });
    const { calls, transport } = fake([{ status: 500, body }]);
    const e = await rejects(createSigexClient(transport).register({ title: "T", description: "D", tempStorageMs: 1 }, signal()));
    expect(e).toMatchObject({ kind: "unavailable", sigexMessage: "Internal error 900101300123", requestId: "7" });
    expect(calls).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.any(String), { op: "register", requestID: "7", message: "Internal error [скрыто]" });
    warn.mockRestore();
  });

  it("message below 500 is rejected", async () => {
    for (const status of [200, 403, 499]) {
      const { transport } = fake([{ status, body: JSON.stringify({ message: "Access denied" }) }]);
      expect((await rejects(createSigexClient(transport).cms({ sigexDocumentId: "A", signId: 1 }, signal()))).kind).toBe("rejected");
    }
  });

  it("отказ несёт HTTP-статус; о регистрации говорит только отказ не про доступ и не про частоту запросов", async () => {
    const refuse = async (status: number, body: unknown = { message: "Refused" }) => {
      const { transport } = fake(Array.from({ length: 2 }, () => ({ status, body: JSON.stringify(body) })));
      return rejects(createSigexClient(transport).signatures({ sigexDocumentId: "A" }, signal()));
    };
    for (const status of [200, 400, 404, 410]) {
      const e = await refuse(status);
      expect([e.status, isRegistrationUnusable(e)]).toEqual([status, true]);
    }
    for (const status of [401, 403, 408, 429, 500, 503]) {
      const e = await refuse(status);
      expect([e.status, isRegistrationUnusable(e)]).toEqual([status, false]);
    }
    expect(isRegistrationUnusable(await refuse(404, {}))).toBe(true);
    expect(isRegistrationUnusable(new SigexError("timeout"))).toBe(false);
    expect(isRegistrationUnusable(new Error("404"))).toBe(false);
  });

  it("5xx json without message is unavailable", async () => {
    const { transport } = fake([{ status: 503, body: JSON.stringify({ x: 1 }) }]);
    const e = await rejects(createSigexClient(transport).register({ title: "T", description: "D", tempStorageMs: 1 }, signal()));
    expect(e.kind).toBe("unavailable");
  });

  it("signatures validates every item", async () => {
    const good = {
      signId: 1,
      userId: "IIN900101300123",
      businessId: "",
      subjectStructure: [[{ oid: "2.5.4.3", value: "X" }]],
    };
    const bads: unknown[] = [
      null,
      { ...good, signId: undefined },
      { ...good, signId: 1.5 },
      { ...good, userId: 5 },
      { ...good, subjectStructure: "x" },
      { ...good, subjectStructure: [["x"]] },
      { ...good, subjectStructure: [[{ oid: 1, value: "X" }]] },
    ];
    for (const item of bads) {
      const { calls, transport } = fake([ok({ signatures: [item] })]);
      const e = await rejects(createSigexClient(transport).signatures({ sigexDocumentId: "AbC123" }, signal()));
      expect(e).toBeInstanceOf(SigexError);
      expect(calls).toHaveLength(1);
    }
    const { transport } = fake([ok({ signatures: [good] }), ok({ signatures: [] })]);
    expect(await createSigexClient(transport).signatures({ sigexDocumentId: "AbC123" }, signal())).toHaveLength(1);
  });
});
