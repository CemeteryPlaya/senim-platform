import { errorMessage, logger } from "@/platform/logger";
import { SigexError } from "./sigex-client";

/** Сессия подписи SIGEX: документ у SIGEX и операция QR (`op`) или уже готовая подпись (`sign`). Уходит в браузер и возвращается. */
export type SigexSession = { doc: string } & ({ op: string } | { sign: number });

/** Единственное место с грамматикой сессии. Символы operationId живого SIGEX подтверждает смоук (scripts/sigex-smoke.ts). */
const SESSION = /^sx1\.([A-Za-z0-9]{1,64})\.(?:op\.([A-Za-z0-9_-]{1,128})|sign\.(\d{1,18}))$/;

export function parseSigexSession(s: string): SigexSession | null {
  const m = SESSION.exec(s);
  if (!m) return null;
  const [, doc, op, sign] = m;
  if (op !== undefined) return { doc, op };
  const signId = Number(sign);
  return Number.isSafeInteger(signId) ? { doc, sign: signId } : null;
}

/**
 * Идентификаторы вне грамматики — отказ сразу: иначе человек подпишет в телефоне, а «Я подписал» такую сессию не примет.
 */
export function formatSigexSession(p: SigexSession): string {
  const s = "op" in p ? `sx1.${p.doc}.op.${p.op}` : `sx1.${p.doc}.sign.${p.sign}`;
  if (parseSigexSession(s)) return s;
  logger.error("sigex: идентификаторы вне грамматики сессии", { session: errorMessage(s).slice(0, 250) });
  throw new SigexError("unavailable");
}
