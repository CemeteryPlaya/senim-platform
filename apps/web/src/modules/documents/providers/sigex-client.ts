import https from "node:https";
import { errorMessage, logger } from "@/platform/logger";

/** HTTP-клиент SIGEX (sigex.kz) по mTLS. Форматы ответов — спека запуска в prod, §2 и §3.2. */

export type SigexTransport = (req: {
  method: "GET" | "POST";
  path: string;
  json?: unknown;
  bytes?: Uint8Array;
  signal: AbortSignal;
}) => Promise<{ status: number; body: string }>;

export class SigexError extends Error {
  constructor(
    readonly kind: "rejected" | "unavailable" | "timeout",
    readonly sigexMessage?: string,
    readonly requestId?: string,
    /** HTTP-статус ответа SIGEX; нет — ответа не было. */
    readonly status?: number,
  ) {
    super(`sigex ${kind}`);
    this.name = "SigexError";
  }
}

/** Отказ в доступе, таймаут запроса, превышение частоты: о документе они ничего не говорят. */
const NOT_ABOUT_DOCUMENT: readonly (number | undefined)[] = [401, 403, 408, 429];

/**
 * Регистрация у SIGEX непригодна (документа нет, данные не принимаются): её можно заменить новой.
 * TODO: сузить по итогу смоука до текста `sigexMessage` (scripts/sigex-smoke.ts печатает ответ на несуществующий документ и на
 * повторный /data): отказ в доступе или исчерпанная квота могут прийти и с другим статусом.
 */
export function isRegistrationUnusable(e: unknown): e is SigexError {
  return e instanceof SigexError && e.kind === "rejected" && !NOT_ABOUT_DOCUMENT.includes(e.status);
}

export type SigexSignatureItem = {
  signId: number;
  userId: string;
  businessId: string;
  subjectStructure: { oid: string; value: string }[][];
  serialNumber: string;
  issuer: string;
  from: number;
  until: number;
  storedAt: number;
  tsp?: { timeStamp: number };
  ocsp?: { certStatus: string };
};

export type SigexOperation =
  | { status: "pending" }
  | { status: "signed"; signId: number }
  | { status: "failed"; reason: "canceled" | "expired" | "error" };

export interface SigexClient {
  register(input: { title: string; description: string; tempStorageMs: number }, signal: AbortSignal): Promise<{ sigexDocumentId: string }>;
  uploadData(input: { sigexDocumentId: string; pdf: Uint8Array }, signal: AbortSignal): Promise<{ sha256: string }>;
  startEgovQr(
    input: { sigexDocumentId: string; description: string },
    signal: AbortSignal,
  ): Promise<{ operationId: string; expiresAt: Date; qrPng: string; mobileLink: string }>;
  operation(input: { sigexDocumentId: string; operationId: string }, signal: AbortSignal): Promise<SigexOperation>;
  signatures(input: { sigexDocumentId: string }, signal: AbortSignal): Promise<SigexSignatureItem[]>;
  cms(input: { sigexDocumentId: string; signId: number }, signal: AbortSignal): Promise<string>;
}

const SHA256_OID = "2.16.840.1.101.3.4.2.1";
const MAX_SIGNATURE_PAGES = 5;
const EXPIRED_MARK = "eGov signing operation expired";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isAbort = (e: unknown) => e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError");

function isSignatureItem(v: unknown): v is SigexSignatureItem {
  if (!isObj(v) || !Number.isInteger(v.signId) || typeof v.userId !== "string") return false;
  const ss = v.subjectStructure;
  return (
    Array.isArray(ss) &&
    ss.every((rdn) => Array.isArray(rdn) && rdn.every((a) => isObj(a) && typeof a.oid === "string" && typeof a.value === "string"))
  );
}

export function createSigexClient(transport: SigexTransport): SigexClient {
  async function once(
    op: string,
    req: { method: "GET" | "POST"; path: string; json?: unknown; bytes?: Uint8Array },
    signal: AbortSignal,
  ): Promise<Obj> {
    let res: { status: number; body: string };
    try {
      res = await transport({ ...req, signal });
    } catch (e) {
      if (isAbort(e) || signal.aborted) throw new SigexError("timeout");
      if (e instanceof SigexError) throw e;
      throw new SigexError("unavailable");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.body);
    } catch {
      throw new SigexError("unavailable", undefined, undefined, res.status);
    }
    if (!isObj(parsed)) throw new SigexError("unavailable", undefined, undefined, res.status);
    if ("message" in parsed && parsed.message !== undefined && parsed.message !== null) {
      const requestId = parsed.requestID === undefined ? undefined : String(parsed.requestID);
      const text = typeof parsed.message === "string" ? parsed.message : undefined;
      logger.warn("sigex: ответ с ошибкой", { op, requestID: requestId, message: errorMessage(parsed.message).slice(0, 200) });
      // 5xx — сбой у SIGEX: запрос мог выполниться, это не точный отказ.
      throw new SigexError(res.status >= 500 ? "unavailable" : "rejected", text, requestId, res.status);
    }
    if (res.status >= 400 && res.status < 500) throw new SigexError("rejected", undefined, undefined, res.status);
    if (res.status < 200 || res.status >= 300) throw new SigexError("unavailable", undefined, undefined, res.status);
    return parsed;
  }

  /** GET повторяется один раз при unavailable, пока signal не истёк; POST — никогда. */
  async function call(
    op: string,
    req: { method: "GET" | "POST"; path: string; json?: unknown; bytes?: Uint8Array },
    signal: AbortSignal,
  ): Promise<Obj> {
    try {
      return await once(op, req, signal);
    } catch (e) {
      if (req.method === "GET" && e instanceof SigexError && e.kind === "unavailable" && !signal.aborted) {
        return once(op, req, signal);
      }
      throw e;
    }
  }

  /** 2xx без ожидаемых полей: исход неясен (SIGEX мог выполнить запрос). "rejected" — только message при статусе < 500 и 4xx. */
  const bad = (op: string) => {
    logger.warn("sigex: неожиданная форма ответа", { op });
    return new SigexError("unavailable");
  };
  const id = (s: string) => encodeURIComponent(s);

  return {
    async register({ title, description, tempStorageMs }, signal) {
      const r = await call(
        "register",
        {
          method: "POST",
          path: "/api",
          json: { title, description, signType: "cms", settings: { private: true, tempStorageAfterRegistration: tempStorageMs } },
        },
        signal,
      );
      if (typeof r.documentId !== "string" || r.documentId === "") throw bad("register");
      return { sigexDocumentId: r.documentId };
    },

    async uploadData({ sigexDocumentId, pdf }, signal) {
      const r = await call("uploadData", { method: "POST", path: `/api/${id(sigexDocumentId)}/data`, bytes: pdf }, signal);
      const digest = isObj(r.digests) ? r.digests[SHA256_OID] : undefined;
      if (typeof digest !== "string") throw bad("uploadData");
      const raw = Buffer.from(digest, "base64");
      if (raw.length !== 32) throw bad("uploadData");
      return { sha256: raw.toString("hex") };
    },

    async startEgovQr({ sigexDocumentId, description }, signal) {
      const r = await call(
        "startEgovQr",
        { method: "POST", path: `/api/${id(sigexDocumentId)}/egovQr`, json: { description, language: "ru" } },
        signal,
      );
      if (
        typeof r.operationId !== "string" ||
        typeof r.expireAt !== "number" ||
        typeof r.qrCode !== "string" ||
        typeof r.eGovMobileLaunchLink !== "string"
      ) {
        throw bad("startEgovQr");
      }
      return { operationId: r.operationId, expiresAt: new Date(r.expireAt), qrPng: r.qrCode, mobileLink: r.eGovMobileLaunchLink };
    },

    async operation({ sigexDocumentId, operationId }, signal) {
      const r = await call("operation", { method: "GET", path: `/api/${id(sigexDocumentId)}/egovOperation/${id(operationId)}` }, signal);
      switch (r.status) {
        case "new":
        case "meta":
        case "data":
          return { status: "pending" };
        case "done":
          return typeof r.signId === "number" ? { status: "signed", signId: r.signId } : { status: "failed", reason: "error" };
        case "canceled":
        case "canceledFromEgov":
          return { status: "failed", reason: "canceled" };
        case "fail": {
          const msg = isObj(r.errors) ? r.errors.sigex : undefined;
          return { status: "failed", reason: typeof msg === "string" && msg.includes(EXPIRED_MARK) ? "expired" : "error" };
        }
        default:
          return { status: "failed", reason: "error" };
      }
    },

    async signatures({ sigexDocumentId }, signal) {
      const out: SigexSignatureItem[] = [];
      let last: number | undefined;
      for (let page = 0; page < MAX_SIGNATURE_PAGES; page++) {
        const q = last === undefined ? "" : `?lastSignId=${last}`;
        const r = await call("signatures", { method: "GET", path: `/api/${id(sigexDocumentId)}${q}` }, signal);
        if (r.signatures !== undefined && !Array.isArray(r.signatures)) throw bad("signatures");
        const items: unknown[] = r.signatures ?? [];
        if (items.length === 0) break;
        if (!items.every(isSignatureItem)) throw bad("signatures");
        out.push(...items);
        last = items[items.length - 1].signId;
      }
      return out;
    },

    async cms({ sigexDocumentId, signId }, signal) {
      const r = await call("cms", { method: "GET", path: `/api/${id(sigexDocumentId)}/signature/${signId}?signFormat=0` }, signal);
      if (typeof r.signature !== "string" || r.signature === "") throw bad("cms");
      return r.signature;
    },
  };
}

/** mTLS-транспорт: TLS 1.3, проверка сертификата сервера включена. */
export function httpsTransport(opts: { baseUrl: string; cert: Buffer; key: Buffer }): SigexTransport {
  return ({ method, path, json, bytes, signal }) =>
    new Promise((resolve, reject) => {
      const payload = bytes !== undefined ? Buffer.from(bytes) : json !== undefined ? Buffer.from(JSON.stringify(json), "utf8") : undefined;
      const headers: Record<string, string | number> = { Accept: "application/json" };
      if (payload) {
        headers["Content-Type"] = bytes !== undefined ? "application/octet-stream" : "application/json";
        headers["Content-Length"] = payload.length;
      }
      const req = https.request(
        new URL(path, opts.baseUrl),
        { method, headers, cert: opts.cert, key: opts.key, minVersion: "TLSv1.3", signal },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
}
