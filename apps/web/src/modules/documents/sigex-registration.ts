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
 *  - перед register пишется попытка: таймаут или падение процесса не теряют возможный расход из учёта;
 *  - id пишется сразу после register: сбой загрузки продолжается дозагрузкой в ту же регистрацию;
 *  - захват принадлежит тому, кто его записал: пишет и освобождает строку только владелец этого значения sigexClaimAt.
 * Документ можно подписывать, только когда задан sigexRegisteredAt (PDF загружен, sha256 сверен). Его значение — время
 * регистрации, а не загрузки: срок хранения у SIGEX идёт от неё, и поздняя дозагрузка его не продлевает.
 */

const t = ru.documents;
const DAY_MS = 86_400_000;
const CLAIM_MS = 30_000;
/** Все вызовы SIGEX под захватом — меньше CLAIM_MS: запас на записи в базу, пока захват ещё не могут перехватить. */
const SIGEX_BUDGET_MS = 25_000;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MONTHLY_QUOTA = 40;
const QUOTA_WARN_FROM = 32;

export type SigexRegistration = { sigexDocumentId: string; rejectedSignIds: number[] };
type Deps = { client: SigexClient; pdf: () => Promise<Uint8Array>; signal: AbortSignal; actor: Actor };
type Doc = { id: string; dealId: string; kind: DocumentKind; number: string; sha256: string };
/** Состояние регистрации в строке документа. */
type State = { sigexDocumentId: string | null; sigexRegisteredAt: Date | null; sigexClaimAt: Date | null; sigexRejectedSignIds: number[] };
/** Захваченный документ: всё, что пишется дальше, пишется с условием «захват всё ещё мой». */
type Claimed = { doc: Doc; claimAt: Date; pdf: Uint8Array; client: SigexClient; signal: AbortSignal; actor: Actor };

const CLEARED = { sigexDocumentId: null, sigexRegisteredAt: null, sigexRejectedSignIds: [] };
const preparing = () => fail.conflict(t.errors.sigexPreparing);
/** Текст отказа SIGEX для аудита и журнала: только с маской (в нём бывает ИИН). */
const reasonOf = (e: unknown) => errorMessage((e instanceof SigexError && e.sigexMessage) || e).slice(0, 200);
const entityOf = (doc: Doc) => ({ entity: { type: "document", id: doc.id }, scope: scopeOf(doc.dealId) });

/** id действующей регистрации документа у SIGEX; нет её — зарегистрировать или довести начатую до конца. */
export async function ensureRegistered(documentId: string, deps: Deps): Promise<SigexRegistration> {
  const pdf = await deps.pdf();
  if (pdf.byteLength > MAX_PDF_BYTES) fail.validation(t.errors.sigexTooLarge);

  const doc = await loadDocument(documentId);
  const { sigexDocumentId, sigexRegisteredAt } = doc;
  const ready = readyOrBusy(doc);
  if (ready) return ready;
  // Начатая регистрация (id есть, данные не загружены) уже потрачена: пока её срок не вышел, дозагрузке предел не мешает.
  const begun = sigexDocumentId !== null && !sigexRegisteredAt && isStored(await registrationTime(doc.id, sigexDocumentId));
  if (!begun) {
    if (sigexDocumentId) await dropExpired(doc, sigexDocumentId, deps.actor);
    const parallel = await checkLimitBeforeClaim(doc);
    if (parallel) return parallel;
  }

  const claim = newClaim(doc, pdf, deps);
  const started = await takeClaim(doc.id, claim.claimAt);
  try {
    return await registerAndUpload(claim, started);
  } finally {
    await releaseClaim(doc.id, claim.claimAt);
  }
}

/**
 * SIGEX точно отказал в чтении готовой регистрации: документа у него уже нет. Заменить её одной новой. Предел сделки исчерпан —
 * регистрация не стирается. Её уже заменил параллельный запрос — вернуть его регистрацию или «готовится», второй не делать.
 */
export async function replaceRegistration(documentId: string, refused: { sigexDocumentId: string; cause: unknown }, deps: Deps): Promise<SigexRegistration> {
  const pdf = await deps.pdf();
  const doc = await loadDocument(documentId);
  const replaced = async () => {
    const fresh = await loadDocument(documentId);
    return fresh.sigexDocumentId === refused.sigexDocumentId ? null : (readyOrBusy(fresh) ?? preparing());
  };
  const usage = await dealUsage(doc.dealId);
  if (usage.reached) return (await replaced()) ?? refuseByLimit(doc.dealId, usage);

  const claim = newClaim(doc, pdf, deps);
  try {
    // Сброс сразу берёт захват: между ними никто не начнёт свою регистрацию.
    if (!(await resetRefused(claim, refused.sigexDocumentId, null, refused.cause))) return (await replaced()) ?? preparing();
    return await registerNew(claim);
  } finally {
    await releaseClaim(doc.id, claim.claimAt);
  }
}

/** Захват и общий срок вызовов SIGEX под ним отсчитываются от одного момента. */
const newClaim = (doc: Doc, pdf: Uint8Array, { client, signal, actor }: Deps): Claimed => ({
  doc,
  claimAt: new Date(),
  pdf,
  client,
  signal: AbortSignal.any([signal, AbortSignal.timeout(SIGEX_BUDGET_MS)]),
  actor,
});

const loadDocument = async (id: string) => (await db.document.findUnique({ where: { id } })) ?? fail.notFound(t.errors.notFound);

/** Действующая регистрация; её сейчас делает другой запрос — «готовится»; иначе null: нужна работа. */
function readyOrBusy(state: State): SigexRegistration | null {
  const { sigexDocumentId, sigexRegisteredAt, sigexClaimAt } = state;
  if (sigexDocumentId && sigexRegisteredAt && isStored(sigexRegisteredAt)) return { sigexDocumentId, rejectedSignIds: state.sigexRejectedSignIds };
  if (sigexClaimAt && sigexClaimAt >= staleBefore(new Date())) preparing();
  return null;
}

/**
 * Предел сделки до захвата. Его могла исчерпать попытка параллельного запроса, начатая после чтения документа, поэтому
 * перед отказом документ перечитывается: регистрация готова — вернуть её, идёт — «готовится», начата — дозагрузить (null).
 */
async function checkLimitBeforeClaim(doc: Doc): Promise<SigexRegistration | null> {
  const usage = await dealUsage(doc.dealId);
  if (!usage.reached) return null;
  const fresh = await loadDocument(doc.id);
  const ready = readyOrBusy(fresh);
  return ready || fresh.sigexDocumentId ? ready : refuseByLimit(doc.dealId, usage);
}

/** Хранилище SIGEX удалит документ через SIGEX_TEMP_STORAGE_DAYS; последние сутки не начинаем подпись в нём. */
const isStored = (registeredAt: Date) => registeredAt.getTime() + (env().SIGEX_TEMP_STORAGE_DAYS - 1) * DAY_MS > Date.now();

const registeredEvent = (documentId: string, sigexDocumentId: string) =>
  ({ action: "document.sigex.registered", entityType: "document", entityId: documentId, after: { equals: { sigexDocumentId } } }) satisfies Prisma.AuditEventWhereInput;

/** Когда документ зарегистрирован у SIGEX. Событие пишется в одной транзакции с id (writeRegistration), без него id не бывает. */
async function registrationTime(documentId: string, sigexDocumentId: string): Promise<Date> {
  const event = await db.auditEvent.findFirst({ where: registeredEvent(documentId, sigexDocumentId), select: { createdAt: true } });
  return event?.createdAt ?? new Date();
}

/** Хранение истекает: сбросить именно эту регистрацию. 0 строк — её уже сбросил параллельный запрос. */
async function dropExpired(doc: Doc, sigexDocumentId: string, actor: Actor): Promise<void> {
  await transaction(async (tx) => {
    const { count } = await tx.document.updateMany({ where: { id: doc.id, sigexDocumentId }, data: CLEARED });
    if (count === 1) await recordAudit(tx, { actor, action: "document.sigex.expired", ...entityOf(doc), before: { sigexDocumentId } });
  });
}

// ─── захват ─────────────────────────────────────────────────────────────────

/** Захват, взятый раньше этого момента, устарел: его можно перехватить. */
const staleBefore = (now: Date) => new Date(now.getTime() - CLAIM_MS);

/**
 * Захват на 30 с и состояние регистрации на момент захвата: прочитанное до него мог изменить другой запрос.
 * Время — часы приложения с точностью до миллисекунды: timestamp(3) хранит его без потерь, и захват сверяется по значению.
 */
async function takeClaim(id: string, claimAt: Date) {
  const free = { OR: [{ sigexClaimAt: null }, { sigexClaimAt: { lt: staleBefore(claimAt) } }] };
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
      // До сброса: предел исчерпан — новой регистрации не будет, и стирать начатую незачем.
      await assertDealLimit(c.doc.dealId);
      if (!(await resetRefused(c, sigexDocumentId, c.claimAt, e))) preparing();
    }
  } else {
    await assertDealLimit(c.doc.dealId);
  }
  return registerNew(c);
}

/** Новая регистрация с загруженным PDF; предел проверил вызывающий. */
async function registerNew(c: Claimed): Promise<SigexRegistration> {
  const sigexDocumentId = await register(c);
  await upload(c, sigexDocumentId);
  return { sigexDocumentId, rejectedSignIds: [] };
}

/**
 * SIGEX отказался принять данные в уже начатую регистрацию: она бесполезна, нужна новая.
 * TODO: сузить по итогу смоука Task 3 до текста `sigexMessage`, которым SIGEX отвечает на повторный /data, — «Access denied»
 * и исчерпанная квота регистрацию сбрасывать не должны.
 */
function isReuploadRejected(e: unknown): e is SigexError {
  return e instanceof SigexError && e.kind === "rejected";
}

/**
 * Стереть регистрацию, в которой SIGEX отказал, и держать захват. `held` — каким захват должен быть до сброса: свой или
 * null (готовая регистрация). false — её уже сменил или захватил другой запрос.
 */
function resetRefused({ doc, claimAt, actor }: Claimed, sigexDocumentId: string, held: Date | null, cause: unknown): Promise<boolean> {
  return transaction(async (tx) => {
    const { count } = await tx.document.updateMany({ where: { id: doc.id, sigexDocumentId, sigexClaimAt: held }, data: { ...CLEARED, sigexClaimAt: claimAt } });
    if (count !== 1) return false;
    await recordAudit(tx, { actor, action: "document.sigex.reset", ...entityOf(doc), before: { sigexDocumentId }, meta: { reason: reasonOf(cause) } });
    return true;
  });
}

/**
 * Новая регистрация (предел проверил вызывающий): попытка в аудит, register, сразу запись id. Не записалась попытка —
 * SIGEX не вызывается: расход без учёта хуже отказа.
 */
async function register(c: Claimed): Promise<string> {
  const { doc, client, signal, actor } = c;
  // Время вышло до вызова — SIGEX не вызывался, расхода нет: попытку не пишем.
  if (signal.aborted) throw new SigexError("timeout");
  await recordAudit(db, { actor, action: "document.sigex.attempt", ...entityOf(doc) });
  const kind = t.kinds[doc.kind];
  const input = { title: t.sigexTitle(kind, doc.number), description: t.sigexDescription(kind, doc.number), tempStorageMs: env().SIGEX_TEMP_STORAGE_DAYS * DAY_MS };
  try {
    const { sigexDocumentId } = await client.register(input, signal).catch((e: unknown) => registerFailed(c, e));
    await saveRegistration(c, sigexDocumentId);
    return sigexDocumentId;
  } finally {
    await warnQuota();
  }
}

/** SIGEX отказал точно — квота цела, попытка закрыта. Иначе исход неизвестен: попытка остаётся в счёте как потраченная. */
async function registerFailed({ doc, actor }: Claimed, e: unknown): Promise<never> {
  if (e instanceof SigexError && e.kind === "rejected") {
    try {
      await recordAudit(db, { actor, action: "document.sigex.refused", ...entityOf(doc), meta: { reason: reasonOf(e) } });
    } catch (auditError) {
      // Вызывающему — отказ SIGEX, а не сбой записи; попытка без исхода остаётся в счёте как потраченная.
      logger.error("sigex: отказ в регистрации не записан в аудит", { documentId: doc.id, dealId: doc.dealId, error: auditError });
    }
  } else {
    const kind = e instanceof SigexError ? e.kind : "unknown";
    logger.error("sigex: исход регистрации неизвестен", { documentId: doc.id, dealId: doc.dealId, kind, reason: reasonOf(e) });
  }
  throw e;
}

/** Записать id; сбой базы — один повтор. Регистрация без записанного id потеряна и видна в журнале по нему. */
async function saveRegistration(c: Claimed, sigexDocumentId: string): Promise<void> {
  const lost = { documentId: c.doc.id, dealId: c.doc.dealId, sigexDocumentId };
  const save = () => writeRegistration(c, sigexDocumentId);
  let saved: boolean;
  try {
    saved = await save().catch(save);
  } catch (e) {
    logger.error("sigex: регистрация потеряна", { ...lost, kind: "database", reason: reasonOf(e) });
    throw e;
  }
  if (saved) return;
  logger.error("sigex: регистрация потеряна", { ...lost, kind: "claim-overtaken" });
  preparing();
}

/**
 * Квота уже потрачена: событие пишется и тогда, когда захват успели перехватить и id записать нельзя (`lost`, ответ false).
 * Повтор после потерянного ответа базы: блокировка строки ждёт конца первой записи, событие с этим id уже есть — второго нет.
 */
function writeRegistration({ doc, claimAt, actor }: Claimed, sigexDocumentId: string): Promise<boolean> {
  const event = { action: "document.sigex.registered", ...entityOf(doc), after: { sigexDocumentId } };
  return transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ sigexDocumentId: string | null }[]>`SELECT "sigexDocumentId" FROM "Document" WHERE id = ${doc.id} FOR UPDATE`;
    const recorded = await tx.auditEvent.count({ where: registeredEvent(doc.id, sigexDocumentId) });
    if (recorded > 0) return row?.sigexDocumentId === sigexDocumentId;
    const { count } = await tx.document.updateMany({ where: { id: doc.id, sigexClaimAt: claimAt, sigexDocumentId: null }, data: { sigexDocumentId } });
    const lost = count !== 1;
    await recordAudit(tx, { actor, ...event, meta: lost ? { lost } : undefined });
    return !lost;
  });
}

/** PDF — в регистрацию; sha256 из ответа обязан совпасть с Document.sha256: подписывается именно он. */
async function upload({ doc, claimAt, pdf, client, signal, actor }: Claimed, sigexDocumentId: string): Promise<void> {
  const { sha256 } = await client.uploadData({ sigexDocumentId, pdf }, signal);
  if (sha256 !== doc.sha256) {
    logger.error("sigex: sha256 загруженного PDF не совпал с документом", { documentId: doc.id, sigexDocumentId });
    await recordAudit(db, { actor, action: "document.sigex.mismatch", ...entityOf(doc), meta: { sigexDocumentId, sha256 } });
    fail.unavailable(t.errors.damaged);
  }
  const { count } = await db.document.updateMany({
    where: { id: doc.id, sigexClaimAt: claimAt, sigexDocumentId },
    data: { sigexRegisteredAt: await registrationTime(doc.id, sigexDocumentId), sigexClaimAt: null },
  });
  if (count !== 1) preparing();
}

// ─── квота ──────────────────────────────────────────────────────────────────

/**
 * Расход с момента `since` — по журналу аудита (он не изменяется), а не по полям документов. `unclear` — попытки без
 * исхода (таймаут, падение процесса, id не записан): SIGEX мог их засчитать.
 */
async function usageSince(since: Date, where: Prisma.AuditEventWhereInput = {}): Promise<{ registered: number; unclear: number }> {
  const actions = ["document.sigex.attempt", "document.sigex.registered", "document.sigex.refused"];
  const rows = await db.auditEvent.groupBy({ by: ["action"], where: { ...where, action: { in: actions }, createdAt: { gte: since } }, _count: { _all: true } });
  const [attempts, registered, refused] = actions.map((action) => rows.find((row) => row.action === action)?._count._all ?? 0);
  return { registered, unclear: Math.max(0, attempts - registered - refused) };
}

type DealUsage = { registered: number; unclear: number; reached: boolean };

/**
 * Страховка от любого пути расхода квоты по кругу: не больше SIGEX_MAX_REGISTRATIONS_PER_DEAL на сделку в месяц (Алматы).
 * Неясные попытки — только за сутки: нажатия во время аварии SIGEX не закрывают подпись до конца месяца.
 * Два разных документа сделки одновременно могут превысить предел на одну регистрацию: захват — на документ, не на сделку.
 */
async function dealUsage(dealId: string): Promise<DealUsage> {
  const documents = await db.document.findMany({ where: { dealId }, select: { id: true } });
  const ofDeal = { entityType: "document", entityId: { in: documents.map((d) => d.id) } };
  const now = new Date();
  const [month, day] = await Promise.all([usageSince(astanaMonthStart(now), ofDeal), usageSince(new Date(now.getTime() - DAY_MS), ofDeal)]);
  const { registered } = month;
  const { unclear } = day;
  return { registered, unclear, reached: registered + unclear >= env().SIGEX_MAX_REGISTRATIONS_PER_DEAL };
}

function refuseByLimit(dealId: string, { registered, unclear }: DealUsage): never {
  logger.warn("sigex: предел регистраций сделки за месяц", { dealId, registered, unclear });
  return fail.conflict(t.errors.sigexLimit);
}

/** Предел под своим захватом: параллельной регистрации этого документа здесь быть не может. */
async function assertDealLimit(dealId: string): Promise<void> {
  const usage = await dealUsage(dealId);
  if (usage.reached) refuseByLimit(dealId, usage);
}

/** Предупреждение о месячной квоте; его сбой не мешает подписи и не прячет исходную ошибку. */
async function warnQuota(): Promise<void> {
  try {
    const { registered, unclear } = await usageSince(astanaMonthStart(new Date()));
    const used = registered + unclear;
    if (used >= QUOTA_WARN_FROM) logger.warn(`SIGEX: использовано ${used} из ${MONTHLY_QUOTA} регистраций`, { registered, unclear });
  } catch (e) {
    logger.warn("sigex: квоту посчитать не удалось", { error: e });
  }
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
