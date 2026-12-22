import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/platform/env";
import { checkSignatureConfig, resetSigexTlsForTests, sigexTls } from "./sigex-config";

const SAVED = { ...process.env };
const CERT_TEXT = "произвольный текст сертификата";
const KEY_TEXT = "произвольный текст ключа";

let dir: string;

function configure(vars: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sigex-config-"));
  writeFileSync(join(dir, "cert1"), CERT_TEXT);
  writeFileSync(join(dir, "key1"), KEY_TEXT);
  resetSigexTlsForTests();
  configure({
    DATABASE_URL: "postgresql://x",
    SIGNATURE_PROVIDER: "sigex",
    SIGEX_TLS_CERT_FILE: join(dir, "cert1"),
    SIGEX_TLS_KEY_FILE: join(dir, "key1"),
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of Object.keys(process.env)) if (!(k in SAVED)) delete process.env[k];
  Object.assign(process.env, SAVED);
  resetEnvCache();
  resetSigexTlsForTests();
});

describe("sigexTls / checkSignatureConfig", () => {
  it("читает сертификат и ключ", () => {
    const tls = sigexTls();
    expect(tls.cert.toString()).toBe(CERT_TEXT);
    expect(tls.key.toString()).toBe(KEY_TEXT);
  });

  it("missing file names the variable", () => {
    configure({ SIGEX_TLS_KEY_FILE: join(dir, "нет-такого") });
    let message = "";
    try {
      checkSignatureConfig();
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    expect(message).toContain("SIGEX_TLS_KEY_FILE");
    expect(message).toContain("ENOENT");
    expect(message).not.toContain(KEY_TEXT);
    expect(message).not.toContain(CERT_TEXT);
  });

  it("empty file is refused", () => {
    writeFileSync(join(dir, "cert1"), "");
    expect(() => checkSignatureConfig()).toThrow(/SIGEX_TLS_CERT_FILE/);
  });

  it("reads once", () => {
    const first = sigexTls();
    writeFileSync(join(dir, "key1"), "другой текст");
    expect(sigexTls()).toBe(first);
    expect(() => checkSignatureConfig()).not.toThrow();
  });

  it("при моке ничего не читает", () => {
    configure({ SIGNATURE_PROVIDER: "mock", SIGEX_TLS_CERT_FILE: undefined, SIGEX_TLS_KEY_FILE: undefined });
    expect(() => checkSignatureConfig()).not.toThrow();
  });
});
