import { ru } from "@/i18n/ru";
import { fail } from "@/platform/errors";
import { logger } from "@/platform/logger";
import { isSameSignature, type SignatureProvider, type SignedCert, type SigningContext, type VerifiedSignature } from "../signature";
import { SigexError, type SigexClient, type SigexSignatureItem } from "./sigex-client";
import { iinOf, subjectName } from "./sigex-dn";
import { formatSigexSession, parseSigexSession } from "./sigex-session";

/**
 * Подпись ЭЦП НУЦ РК через SIGEX и eGov Mobile (спека запуска в prod, §3.4–3.5). Состояния провайдер не держит: сессия — в
 * sessionId, регистрация и отвергнутые подписи — в строке документа (ctx). Каких данных нет, та проверка не пройдена.
 */

const e = ru.documents.errors;
/** Готовая подпись у SIGEX не истекает; срок — только чтобы открытая вкладка начала заново. */
const READY_TTL_MS = 60 * 60_000;
const PNG_PREFIX = "data:image/png;base64,";
/** Document.sigexRejectedSignIds — int4: подпись с другим номером нельзя было бы отметить отвергнутой. */
const MAX_SIGN_ID = 2 ** 31 - 1;
const isKnownSignId = (signId: number) => Number.isInteger(signId) && signId > 0 && signId <= MAX_SIGN_ID;

const stale = () => fail.validation(e.sessionStale);
const isSignedBy = (item: SigexSignatureItem, iin: string | undefined) => iin !== undefined && iinOf(item.userId) === iin;
/** Подпись уже записана за другую сторону (подписант у сторон один): этой нужна своя. */
function isUsed(item: SigexSignatureItem, { usedSignatures }: SigningContext): boolean {
  const { serial: certSerial, signedAt } = certOf(item);
  return usedSignatures.some((used) => isSameSignature(used, { certSerial, signedAt }));
}

export function createSigexProvider(client: SigexClient): SignatureProvider {
  /**
   * Регистрация документа и подписи в ней. Точный отказ SIGEX в чтении регистрации, готовой до этого вызова, значит, что
   * документа у него больше нет: она заменяется новой, один раз. Сделанную в этом же вызове отказ не сбрасывает.
   */
  async function registrationWithSignatures(ctx: SigningContext) {
    const read = async (registration: Awaited<ReturnType<SigningContext["ensureRegistered"]>>) => ({
      ...registration,
      signatures: await client.signatures({ sigexDocumentId: registration.sigexDocumentId }, ctx.signal),
    });
    const registration = await ctx.ensureRegistered();
    const { sigexDocumentId } = registration;
    try {
      return await read(registration);
    } catch (cause) {
      const isGone = cause instanceof SigexError && cause.kind === "rejected" && sigexDocumentId === ctx.sigexDocumentId;
      if (!isGone) throw cause;
      return read(await ctx.replaceRegistration({ sigexDocumentId, cause }));
    }
  }

  return {
    name: "sigex",

    async startSigning({ description, method }, ctx) {
      if (method !== "EGOV_QR") fail.validation(e.ncalayerUnavailable);
      // Человек уже подписал, а «Я подписал» не нажал (телефон выгрузил вкладку): второй раз подписывать не нужно.
      const { sigexDocumentId, rejectedSignIds, signatures } = await registrationWithSignatures(ctx);
      const ready = signatures.find((s) => isSignedBy(s, ctx.expectedIin) && isKnownSignId(s.signId) && !rejectedSignIds.includes(s.signId) && !isUsed(s, ctx));
      if (ready) {
        return { sessionId: formatSigexSession({ doc: sigexDocumentId, sign: ready.signId }), method, expiresAt: new Date(Date.now() + READY_TTL_MS), ready: true };
      }
      const qr = await client.startEgovQr({ sigexDocumentId, description }, ctx.signal);
      return {
        sessionId: formatSigexSession({ doc: sigexDocumentId, op: qr.operationId }),
        method,
        qrImage: qr.qrPng.startsWith(PNG_PREFIX) ? qr.qrPng : PNG_PREFIX + qr.qrPng,
        mobileLink: qr.mobileLink,
        expiresAt: qr.expiresAt,
      };
    },

    async getResult(sessionId, ctx) {
      const session = parseSigexSession(sessionId);
      const { sigexDocumentId, signal } = ctx;
      if (!session || !sigexDocumentId || session.doc !== sigexDocumentId) return stale();

      let signId: number;
      if ("sign" in session) {
        signId = session.sign;
      } else {
        const operation = await client.operation({ sigexDocumentId, operationId: session.op }, signal);
        if (operation.status !== "signed") return operation;
        ({ signId } = operation);
      }
      if (!isKnownSignId(signId)) {
        logger.error("sigex: signId вне int4", { sigexDocumentId, signId });
        return { status: "failed", reason: "error" };
      }
      if (ctx.rejectedSignIds.includes(signId)) return stale();

      const item = (await client.signatures({ sigexDocumentId }, signal)).find((s) => s.signId === signId);
      // Готовую подпись сервер предлагает только её владельцу: другой ИИН — подделанная сессия, чужую подпись не трогаем.
      if ("sign" in session && !(item && isSignedBy(item, ctx.expectedIin))) return stale();
      if (!item) {
        logger.error("sigex: подписи завершённой операции нет в списке", { sigexDocumentId, signId });
        return { status: "failed", reason: "error" };
      }
      const cms = await client.cms({ sigexDocumentId, signId }, signal);
      if (!looksLikeCms(cms)) {
        logger.error("sigex: CMS подписи не читается", { sigexDocumentId, signId, length: cms.length });
        return { status: "failed", reason: "error" };
      }
      return { status: "signed", cms, method: "EGOV_QR", cert: certOf(item), signId };
    },

    /**
     * Без вызовов SIGEX. Что подписан именно этот документ, проверено раньше: sha256 загруженного PDF сверен при регистрации
     * (sigex-registration.ts), а подпись взята из неё (getResult).
     */
    async verify({ cert }) {
      return cert ? verifyCert(cert) : { valid: false, reason: e.signCheckFailed };
    },
  };
}

function verifyCert(cert: SignedCert): VerifiedSignature {
  const { subjectName: certSubject, serial: certSerial, signedAt } = cert;
  if (!cert.hasTimestamp) return { valid: false, reason: e.noTimestamp };
  if (cert.organization) return { valid: false, reason: e.organizationCert };
  // Invalid Date в сравнении даёт false: неизвестный срок — не действовал.
  const inForce = cert.validFrom <= signedAt && signedAt <= cert.validUntil;
  if (!inForce || !cert.ocspGood || !certSerial || !certSubject) return { valid: false, reason: e.certInvalid };
  return { valid: true, certSubject, certSerial, certIin: cert.iin, signedAt };
}

/** Клиент проверил только signId, userId и subjectStructure: остальных полей в ответе может не быть. */
function certOf(item: SigexSignatureItem): SignedCert {
  const timestamp = dateOf(item.tsp?.timeStamp);
  return {
    subjectName: subjectName(item.subjectStructure),
    serial: textOf(item.serialNumber),
    iin: iinOf(item.userId),
    issuer: textOf(item.issuer),
    validFrom: dateOf(item.from) ?? new Date(NaN),
    validUntil: dateOf(item.until) ?? new Date(NaN),
    signedAt: timestamp ?? dateOf(item.storedAt) ?? new Date(NaN),
    ocspGood: item.ocsp?.certStatus === "good",
    hasTimestamp: timestamp !== null,
    organization: item.businessId !== "",
  };
}

/** base64, внутри которого DER SEQUENCE (первый байт 0x30); содержимое CMS не разбирается. */
function looksLikeCms(cms: string): boolean {
  const text = cms.replace(/\s+/g, "");
  return text.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(text) && Buffer.from(text, "base64")[0] === 0x30;
}

const textOf = (v: unknown) => (typeof v === "string" ? v : "");

/** Миллисекунды SIGEX → дата; не число — нет даты (new Date(null) дал бы 1970 год). */
function dateOf(v: unknown): Date | null {
  const date = typeof v === "number" ? new Date(v) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}
