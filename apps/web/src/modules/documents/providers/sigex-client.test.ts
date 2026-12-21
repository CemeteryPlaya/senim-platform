import { describe, expect, it } from "vitest";
import { createSigexClient, SigexError, type SigexTransport } from "./sigex-client";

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

  it("uploadData without sha256 digest is rejected", async () => {
    const { transport } = fake([ok({ digests: {} })]);
    const e = await rejects(createSigexClient(transport).uploadData({ sigexDocumentId: "AbC123", pdf: new Uint8Array(1) }, signal()));
    expect(e).toBeInstanceOf(SigexError);
    expect(e.kind).toBe("rejected");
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
    const { calls, transport } = fake([ok({ signatures: [{ signId: 1 }] }), ok({ signatures: [{ signId: 2 }] }), ok({ signatures: [] })]);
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
      return ok({ signatures: [{ signId: n }] });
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
});
