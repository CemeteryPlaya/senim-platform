import { env } from "@/platform/env";
import type { SignatureProvider } from "../signature";
import { isMockSession, mockSignatureProvider } from "./mock-signature";
import { createSigexProvider } from "./sigex";
import { createSigexClient, httpsTransport, type SigexClient } from "./sigex-client";
import { sigexTls } from "./sigex-config";
import { parseSigexSession } from "./sigex-session";

let client: SigexClient | null = null;

/** Клиент SIGEX — один на процесс: им пользуются и провайдер, и регистрация документа (sigex-registration.ts). */
export function sigexClient(): SigexClient {
  client ??= createSigexClient(httpsTransport({ baseUrl: env().SIGEX_BASE_URL, ...sigexTls() }));
  return client;
}

/** Только для тестов: подставить поддельный клиент (null — забыть). */
export function setSigexClientForTests(c: SigexClient | null): void {
  if (process.env.NODE_ENV !== "test") throw new Error("setSigexClientForTests: только для тестов (NODE_ENV=test)");
  client = c;
}

/** Провайдер подписи по SIGNATURE_PROVIDER. */
export function signatureProvider(): SignatureProvider {
  switch (env().SIGNATURE_PROVIDER) {
    case "mock":
      return mockSignatureProvider;
    case "sigex":
      return createSigexProvider(sigexClient());
  }
}

/** Похоже ли значение из браузера на сессию подписи: грамматика SIGEX или мока. Чья она и годна ли — решает провайдер. */
export const isSigningSessionId = (s: string): boolean => parseSigexSession(s) !== null || isMockSession(s);
