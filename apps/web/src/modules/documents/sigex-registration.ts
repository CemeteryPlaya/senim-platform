import type { DocumentKind } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { recordAudit, type Actor } from "@/modules/audit";
import { astanaMonthStart } from "@/platform/astana";
import { db, transaction, type Prisma } from "@/platform/db";
import { env } from "@/platform/env";
import { fail } from "@/platform/errors";
import { errorMessage, logger } from "@/platform/logger";
import { scopeOf } from "./issue";
import { SigexError, type SigexClient } from "./providers/sigex-client";

/**
 * Регистрация документа у SIGEX (спека запуска в prod, §3.3). Каждый register тратит платную месячную квоту, поэтому:
 *  - вызовы SIGEX идут под захватом (Document.sigexClaimAt), но вне транзакций и блокировок строк;
 *  - id пишется сразу после register: сбой загрузки продолжается дозагрузкой в ту же регистрацию;
 *  - захват принадлежит тому, кто его записал: пишет и освобождает строку только владелец этого значения sigexClaimAt.
 * Документ можно подписывать, только когда задан sigexRegisteredAt (PDF загружен, sha256 сверен).
 */

const t = ru.documents;
const DAY_MS = 86_400_000;
const CLAIM_MS = 30_000;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MONTHLY_QUOTA = 40;
const QUOTA_WARN_FROM = 32;
const REGISTERED = "document.sigex.registered";

export type SigexRegistration = { sigexDocumentId: string; rejectedSignIds: number[] };
type Deps = { client: SigexClient; pdf: () => Promise<Uint8Array>; signal: AbortSignal; actor: Actor };
type Doc = { id: string; dealId: string; kind: DocumentKind; number: string; sha256: string };
/** Захваченный документ: всё, что пишется дальше, пишется с условием «захват всё ещё мой». */
type Claimed = { doc: Doc; claimAt: Date; pdf: Uint8Array; deps: Deps };

const CLEARED = { sigexDocumentId: null, sigexRegisteredAt: null, sigexRejectedSignIds: [] };
const preparing = () => fail.conflict(t.errors.sigexPreparing);
const entityOf = (doc: Doc) => ({ entity: { type: "document", id: doc.id }, scope: scopeOf(doc.dealId) });

/** id действующей регистрации документа у SIGEX; нет её — зарегистрировать или довести начатую до конца. */
export async function ensureRegistered(documentId: string, deps: Deps): Promise<SigexRegistration> {
  const pdf = await deps.pdf();
  if (pdf.byteLength > MAX_PDF_BYTES) fail.validation(t.errors.sigexTooLarge);

  const doc = await db.document.findUnique({ where: { id: documentId } });
  if (!doc) return fail.notFound(t.errors.notFound);
  const { sigexDocumentId, sigexRegisteredAt } = doc;
  if (sigexDocumentId && sigexRegisteredAt) {
    if (isStored(sigexRegisteredAt)) return { sigexDocumentId, rejectedSignIds: doc.sigexRejectedSignIds };
    await dropExpired(doc, sigexDocumentId, deps.actor);
  }
  // Начатая регистрация (id есть, данные не загружены) уже потрачена: дозагрузке предел не мешает.
  if (!sigexDocumentId || sigexRegisteredAt) await assertDealLimit(doc.dealId);

  const claimAt = new Date();
  const started = await takeClaim(doc.id, claimAt);
  try {
    return await registerAndUpload({ doc, claimAt, pdf, deps }, started);
  } finally {
    await releaseClaim(doc.id, claimAt);
  }
}

/** Хранилище SIGEX удалит документ через SIGEX_TEMP_STORAGE_DAYS; последние сутки не начинаем подпись в нём. */
const isStored = (registeredAt: Date) => registeredAt.getTime() + (env().SIGEX_TEMP_STORAGE_DAYS - 1) * DAY_MS > Date.now();

/** Хранение истекает: сбросить именно эту регистрацию. 0 строк — её уже сбросил параллельный запрос. */
async function dropExpired(doc: Doc, sigexDocumentId: string, actor: Actor): Promise<void> {
  await transaction(async (tx) => {
    const { count } = await tx.document.updateMany({ where: { id: doc.id, sigexDocumentId }, data: CLEARED });
    if (count === 1) await recordAudit(tx, { actor, action: "document.sigex.expired", ...entityOf(doc), before: { sigexDocumentId } });
  });
}

// ─── захват ─────────────────────────────────────────────────────────────────

/**
 * Захват на 30 с и состояние регистрации на момент захвата: прочитанное до него мог изменить другой запрос.
 * Время — часы приложения с точностью до миллисекунды: timestamp(3) хранит его без потерь, и захват сверяется по значению.
 */
async function takeClaim(id: string, claimAt: Date) {
  const free = { OR: [{ sigexClaimAt: null }, { sigexClaimAt: { lt: new Date(claimAt.getTime() - CLAIM_MS) } }] };
  const [claimed] = await db.document.updateManyAndReturn({
    where: { id, sigexRegisteredAt: null, ...free },
    data: { sigexClaimAt: claimAt },
    select: { sigexDocumentId: true, sigexRejectedSignIds: true },
  });
  return claimed ?? preparing();
}

/** Освободить свой захват: успех его уже снял, перехваченный — чужой. Сбой не прячет исходную ошибку: захват истечёт сам. */
async function releaseClaim(id: string, claimAt: Date): Promise<void> {
  try {
    await db.document.updateMany({ where: { id, sigexClaimAt: claimAt }, data: { sigexClaimAt: null } });
  } catch (e) {
    logger.warn("sigex: захват регистрации не освобождён", { documentId: id, error: e });
  }
}

// ─── шаги под захватом ──────────────────────────────────────────────────────

/** Начатая регистрация — дозагрузка; SIGEX не принял повтор — один сброс и новая регистрация в том же вызове. */
async function registerAndUpload(c: Claimed, started: { sigexDocumentId: string | null; sigexRejectedSignIds: number[] }): Promise<SigexRegistration> {
  const { sigexDocumentId } = started;
  if (sigexDocumentId) {
    try {
      await upload(c, sigexDocumentId);
      return { sigexDocumentId, rejectedSignIds: started.sigexRejectedSignIds };
    } catch (e) {
      if (!isReuploadRejected(e)) throw e;
      await dropRejected(c, sigexDocumentId, e);
    }
  }
  const fresh = await register(c);
  await upload(c, fresh);
  return { sigexDocumentId: fresh, rejectedSignIds: [] };
}

/**
 * SIGEX отказался принять данные в уже начатую регистрацию: она бесполезна, нужна новая.
 * TODO: сузить по итогу смоука Task 3 до текста `sigexMessage`, которым SIGEX отвечает на повторный /data, — «Access denied»
 * и исчерпанная квота регистрацию сбрасывать не должны.
 */
function isReuploadRejected(e: unknown): e is SigexError {
  return e instanceof SigexError && e.kind === "rejected";
}

async function dropRejected({ doc, claimAt, deps }: Claimed, sigexDocumentId: string, e: SigexError): Promise<void> {
  await transaction(async (tx) => {
    const { count } = await tx.document.updateMany({ where: { id: doc.id, sigexClaimAt: claimAt, sigexDocumentId }, data: CLEARED });
    if (count !== 1) preparing();
    const reason = errorMessage(e.sigexMessage ?? e).slice(0, 200);
    await recordAudit(tx, { actor: deps.actor, action: "document.sigex.reset", ...entityOf(doc), before: { sigexDocumentId }, meta: { reason } });
  });
}

/** Новая регистрация: предел сделки, register, сразу запись id. */
async function register(c: Claimed): Promise<string> {
  const { doc, deps } = c;
  await assertDealLimit(doc.dealId);
  const kind = t.kinds[doc.kind];
  const { sigexDocumentId } = await deps.client.register(
    { title: t.sigexTitle(kind, doc.number), description: t.sigexDescription(kind, doc.number), tempStorageMs: env().SIGEX_TEMP_STORAGE_DAYS * DAY_MS },
    deps.signal,
  );
  await saveRegistration(c, sigexDocumentId);
  await warnQuota();
  return sigexDocumentId;
}

/**
 * Квота уже потрачена: событие пишется и тогда, когда захват успели перехватить и id записать нельзя (`lost`) — иначе счёт
 * месяца разойдётся с SIGEX. Потерянная регистрация видна в журнале по своему id.
 */
async function saveRegistration({ doc, claimAt, deps }: Claimed, sigexDocumentId: string): Promise<void> {
  const lost = (extra: Record<string, unknown>) => logger.error("sigex: регистрация потеряна", { documentId: doc.id, sigexDocumentId, ...extra });
  let saved: boolean;
  try {
    saved = await transaction(async (tx) => {
      const { count } = await tx.document.updateMany({ where: { id: doc.id, sigexClaimAt: claimAt, sigexDocumentId: null }, data: { sigexDocumentId } });
      await recordAudit(tx, { actor: deps.actor, action: REGISTERED, ...entityOf(doc), after: { sigexDocumentId }, meta: count === 1 ? undefined : { lost: true } });
      return count === 1;
    });
  } catch (e) {
    lost({ error: e });
    throw e;
  }
  if (saved) return;
  lost({ reason: "claim-overtaken" });
  preparing();
}

/** PDF — в регистрацию; sha256 из ответа обязан совпасть с Document.sha256: подписывается именно он. */
async function upload({ doc, claimAt, pdf, deps }: Claimed, sigexDocumentId: string): Promise<void> {
  const { sha256 } = await deps.client.uploadData({ sigexDocumentId, pdf }, deps.signal);
  if (sha256 !== doc.sha256) {
    logger.error("sigex: sha256 загруженного PDF не совпал с документом", { documentId: doc.id, sigexDocumentId });
    await recordAudit(db, { actor: deps.actor, action: "document.sigex.mismatch", ...entityOf(doc), meta: { sigexDocumentId, sha256 } });
    fail.unavailable(t.errors.damaged);
  }
  const { count } = await db.document.updateMany({
    where: { id: doc.id, sigexClaimAt: claimAt, sigexDocumentId },
    data: { sigexRegisteredAt: new Date(), sigexClaimAt: null },
  });
  if (count !== 1) preparing();
}

// ─── квота ──────────────────────────────────────────────────────────────────

/** Регистрации с начала месяца по Алматы — по журналу аудита (он не изменяется), а не по полям документов. */
const registrationsThisMonth = (where: Prisma.AuditEventWhereInput = {}) =>
  db.auditEvent.count({ where: { ...where, action: REGISTERED, createdAt: { gte: astanaMonthStart(new Date()) } } });

/** Страховка от любого пути расхода квоты по кругу: не больше SIGEX_MAX_REGISTRATIONS_PER_DEAL на сделку в месяц. */
async function assertDealLimit(dealId: string): Promise<void> {
  const documents = await db.document.findMany({ where: { dealId }, select: { id: true } });
  const used = await registrationsThisMonth({ entityType: "document", entityId: { in: documents.map((d) => d.id) } });
  if (used < env().SIGEX_MAX_REGISTRATIONS_PER_DEAL) return;
  logger.warn("sigex: предел регистраций сделки за месяц", { dealId, used });
  fail.conflict(t.errors.sigexLimit);
}

async function warnQuota(): Promise<void> {
  const used = await registrationsThisMonth();
  if (used >= QUOTA_WARN_FROM) logger.warn(`SIGEX: использовано ${used} из ${MONTHLY_QUOTA} регистраций`, { used });
}

// ─── отвергнутая подпись ────────────────────────────────────────────────────

/**
 * ARNA не приняла подпись signId этой регистрации (§3.5): больше её не предлагать. Регистрация остаётся — новая тратила бы
 * квоту. 0 строк — подпись уже отмечена или регистрация сменилась: записи нет.
 */
export async function rejectSigexSignature(documentId: string, input: { sigexDocumentId: string; signId: number; reason: string; actor: Actor }): Promise<void> {
  const { sigexDocumentId, signId, actor } = input;
  await transaction(async (tx) => {
    const [doc] = await tx.document.updateManyAndReturn({
      where: { id: documentId, sigexDocumentId, NOT: { sigexRejectedSignIds: { has: signId } } },
      data: { sigexRejectedSignIds: { push: signId } },
    });
    if (!doc) return;
    await recordAudit(tx, { actor, action: "document.sigex.rejected", ...entityOf(doc), meta: { sigexDocumentId, signId, reason: errorMessage(input.reason) } });
  });
}
