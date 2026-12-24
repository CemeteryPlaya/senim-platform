import QRCode from "qrcode";
import type { DealStatus, DocumentKind, DocumentStatus, SignMethod, SignParty } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { recordAudit, requestOrigin } from "@/modules/audit";
import { isFullySigned, isSignable, missingOf, onDocumentSigned, processDealMoney, signingFlags, type SignedParties } from "@/modules/deal-core";
import { actorOf, revealParties, verifySignerIin, type CurrentUser, type PartyDetails } from "@/modules/identity";
import { notify } from "@/modules/notifications";
import { encryptPii, last4 } from "@/platform/crypto";
import { db, isUniqueViolation, transaction, type Db, type Tx } from "@/platform/db";
import { expectOneUpdated, fail } from "@/platform/errors";
import { enqueueJob } from "@/platform/jobs";
import { errorMessage, logger } from "@/platform/logger";
import { canReadDocument, partyOf } from "./access";
import { EMAIL_ACT_JOB } from "./email";
import { assertHandImage, storeHandImage } from "./hand-image";
import { lockDeal, scopeOf } from "./issue";
import { originalPdfBytes } from "./original-pdf";
import { sigexClient, signatureProvider } from "./providers";
import { SigexError } from "./providers/sigex-client";
import { parseSigexSession } from "./providers/sigex-session";
import { ensureRegistered, rejectSigexSignature, replaceRegistration } from "./sigex-registration";
import { isSameSignature, type SigningContext, type SigningResult } from "./signature";
import type { StartedSigning } from "./views";

const t = ru.documents;

// ─── доступ и шаг сделки ────────────────────────────────────────────────────

function loadDocument(client: Db, documentId: string) {
  return client.document.findUnique({
    where: { id: documentId },
    include: {
      deal: { select: { id: true, number: true, title: true, status: true, clientId: true, executor: { select: { userId: true } } } },
      signatures: { select: { party: true, certSerial: true, signedAt: true } },
      handSignatures: { select: { party: true } },
    },
  });
}

type LoadedDocument = NonNullable<Awaited<ReturnType<typeof loadDocument>>>;

const signedParties = (doc: { signatures: { party: SignParty }[]; handSignatures: { party: SignParty }[] }): SignedParties => ({
  hand: doc.handSignatures.map((s) => s.party),
  ecp: doc.signatures.map((s) => s.party),
});

/** Документ, который пользователь вправе видеть; иначе «не найден» (не раскрываем, что он существует). */
export async function readableDocument(user: CurrentUser, documentId: string): Promise<LoadedDocument> {
  const doc = await loadDocument(db, documentId);
  if (!doc || !canReadDocument(user, doc)) return fail.notFound(t.errors.notFound);
  return doc;
}

/**
 * Шаг сделки принимает подпись документа: оферту — пока сделка CREATED и оферта не заключена;
 * акт — пока сделка READY и спор не открыт (открытый спор замораживает все переходы, ADR-009 раздел 3).
 */
export async function dealAcceptsSignature(client: Db, dealId: string, kind: DocumentKind): Promise<boolean> {
  const deal = await client.deal.findUniqueOrThrow({
    where: { id: dealId },
    select: { status: true, signedAt: true, disputes: { where: { status: "OPEN" }, select: { id: true }, take: 1 } },
  });
  if (kind === "CONTRACT") return deal.status === "CREATED" && deal.signedAt === null;
  if (kind === "ACCEPTANCE_ACT") return deal.status === "READY" && deal.disputes.length === 0;
  return false;
}

function assertOpen(status: DocumentStatus, dealStatus: DealStatus) {
  // Отмена снимает оферту с подписания, но новой версии у отменённой сделки нет — звать к ней нельзя.
  if (status === "SUPERSEDED") fail.conflict(dealStatus === "CANCELLED" ? t.errors.dealNotSignable : t.errors.superseded);
  if (status === "SIGNED") fail.conflict(t.errors.alreadySigned);
}

/** Сторона, которая может подписать документ: сторона сделки, документ подписывается, версия действует. */
async function signerOf(user: CurrentUser, documentId: string): Promise<{ doc: LoadedDocument; party: SignParty }> {
  const doc = await readableDocument(user, documentId);
  const party = partyOf(user, doc.deal);
  if (!party) return fail.forbidden(t.errors.operatorCannotSign);
  if (!isSignable(doc.kind)) return fail.conflict(t.errors.notSignableKind);
  assertOpen(doc.status, doc.deal.status);
  return { doc, party };
}

/**
 * Под блокировкой сделки и строки документа — повторная проверка всего, что могло измениться
 * между нажатием и записью: версия, статус, шаг сделки, подписи (двойной клик, вторая вкладка).
 */
async function lockedState(tx: Tx, doc: LoadedDocument) {
  // Порядок блокировок как в issue.ts и deal-core: сначала сделка, потом документ.
  await lockDeal(tx, doc.dealId);
  const [locked] = await tx.$queryRaw<{ status: DocumentStatus; sha256: string }[]>`
    SELECT status, sha256 FROM "Document" WHERE id = ${doc.id} FOR UPDATE`;
  const fresh = await loadDocument(tx, doc.id);
  if (!locked || !fresh) return fail.notFound(t.errors.notFound);
  assertOpen(locked.status, fresh.deal.status);
  if (locked.sha256 !== doc.sha256) fail.conflict(t.errors.superseded);
  if (!(await dealAcceptsSignature(tx, doc.dealId, doc.kind))) fail.conflict(t.errors.dealNotSignable);
  return { sha256: locked.sha256, have: signedParties(fresh), rejectedSignIds: fresh.sigexRejectedSignIds, usedSignatures: fresh.signatures };
}

// ─── полностью подписан ─────────────────────────────────────────────────────

/**
 * После каждой подписи (в той же транзакции): все требуемые подписи есть — документ SIGNED,
 * deal-core.onDocumentSigned (оферта заключена / акт → ACCEPTED и выплата), письмо с актом обеим сторонам.
 * Иначе, если сторона поставила все свои подписи, — уведомление второй стороне.
 * Своего уведомления «документ подписан всеми» нет: подписываются только оферта и акт, и о каждом обеим сторонам уже
 * сообщает deal-core («Оферта заключена», «Мебель принята») — второе было бы дублем того же события.
 */
async function afterSignature(tx: Tx, doc: LoadedDocument, user: CurrentUser, party: SignParty): Promise<{ fullySigned: boolean }> {
  const fresh = await loadDocument(tx, doc.id);
  if (!fresh) return fail.notFound(t.errors.notFound);
  const have = signedParties(fresh);
  const flags = signingFlags();
  const kind = t.kinds[doc.kind];
  const otherUserId = party === "CLIENT" ? doc.deal.executor.userId : doc.deal.clientId;
  const link = `/deals/${doc.dealId}`;

  if (!isFullySigned(doc.kind, flags, have)) {
    const mine = missingOf(doc.kind, flags, party, have);
    if (!mine.hand && !mine.ecp) {
      const order = ru.deal.notify.order(doc.deal.title, doc.deal.number);
      await notify(tx, { userId: otherUserId, kind: "document.signed_by_party", title: t.notify.signedByParty.title(kind, party), body: t.notify.signedByParty.body(order, doc.number), link });
    }
    return { fullySigned: false };
  }

  expectOneUpdated(await tx.document.updateMany({ where: { id: doc.id, status: "SIGNING" }, data: { status: "SIGNED", signedAt: new Date() } }));
  await recordAudit(tx, {
    actor: actorOf(user),
    action: "document.signed",
    entity: { type: "document", id: doc.id },
    scope: scopeOf(doc.dealId),
    before: { status: "SIGNING" },
    after: { status: "SIGNED", sha256: doc.sha256 },
  });
  await onDocumentSigned(tx, doc.id);
  if (doc.kind === "ACCEPTANCE_ACT") await enqueueJob(tx, { kind: EMAIL_ACT_JOB, payload: { documentId: doc.id }, dedupeKey: `${EMAIL_ACT_JOB}:${doc.id}` });
  return { fullySigned: true };
}

/**
 * После коммита подписи: акт подписан полностью — распоряжение о выплате (его записал deal-core в транзакции подписи)
 * исполняется сразу, как оплата в payForDeal: mock завершает сделку, manual оставляет операции оператору.
 * Сбой провайдера здесь подпись не отменяет — операцию доведёт задача payments.
 */
async function afterCommit(doc: LoadedDocument, result: { fullySigned: boolean }): Promise<{ fullySigned: boolean }> {
  if (result.fullySigned && doc.kind === "ACCEPTANCE_ACT") await processDealMoney(doc.dealId);
  return result;
}

// ─── собственноручная подпись ───────────────────────────────────────────────

export type HandSignatureInput = { documentId: string } & ({ image: Uint8Array; typedName?: undefined } | { typedName: string; image?: undefined });

/**
 * Собственноручная подпись (решение 2.2.4 а): рисунок PNG с холста или напечатанное имя (клавиатурная
 * альтернатива). Сохраняется хэш документа на момент подписи, время, IP и устройство. Двойной клик —
 * одна подпись: под блокировкой вторая попытка видит готовую подпись (и уникальный индекс documentId+party).
 */
export async function signByHand(user: CurrentUser, input: HandSignatureInput): Promise<{ fullySigned: boolean }> {
  const typedName = input.typedName?.trim();
  if (input.image) await assertHandImage(input.image);
  else if (!typedName || typedName.length < 2 || typedName.length > 120) fail.validation(t.errors.typedNameLength);

  const { doc, party } = await signerOf(user, input.documentId);
  if (!missingOf(doc.kind, signingFlags(), party, { hand: [], ecp: [] }).hand) fail.conflict(t.errors.handNotRequired);
  const origin = await requestOrigin();

  return afterCommit(doc, await transaction(async (tx) => {
    const { sha256, have } = await lockedState(tx, doc);
    if (have.hand.includes(party)) fail.conflict(t.errors.alreadySignedByYou);
    const image = input.image ? await storeHandImage(tx, input.image, user.id) : null;
    try {
      await tx.handSignature.create({
        data: { documentId: doc.id, userId: user.id, party, imageFileId: image?.id ?? null, typedName: image ? null : typedName, documentSha256: sha256, ip: origin.ip, userAgent: origin.userAgent },
      });
    } catch (e) {
      if (isUniqueViolation(e)) fail.conflict(t.errors.alreadySignedByYou);
      throw e;
    }
    await recordAudit(tx, {
      actor: actorOf(user),
      action: "document.hand_signature.added",
      entity: { type: "document", id: doc.id },
      scope: scopeOf(doc.dealId),
      after: { party, kind: image ? "image" : "typed", documentSha256: sha256 },
      origin,
    });
    return afterSignature(tx, doc, user, party);
  }));
}

// ─── ЭЦП ────────────────────────────────────────────────────────────────────

/**
 * Подписант стороны из реквизитов identity (ADR-003; та же сторона, что сверяет VerifySignerIin): заказчик — ФИО и ИИН
 * личности; мастер ТОО — директор своим сертификатом (signer*); ИП и самозанятый — владелец (ИИН стороны).
 * TODO(ТОО): сверять и БИН организации из сертификата юрлица, когда провайдер станет его возвращать.
 */
function signerOfParty(d: PartyDetails | undefined, party: SignParty): { fullName: string; iin: string | null } {
  if (!d) return { fullName: "", iin: null };
  if (party === "CLIENT") return { fullName: d.fullName ?? "", iin: d.iin };
  if (d.legalForm === "TOO") return { fullName: d.signerFullName ?? "", iin: d.signerIin };
  return { fullName: d.signerFullName ?? d.legalName ?? "", iin: d.legalForm ? d.binIin : null };
}

/**
 * Кто подписывает ЭЦП за сторону: ФИО и ИИН — из identity (RevealPartyDetails, цель CONTRACT — подпись документов сделки,
 * reference_id — сделка). Раскрывается только сам подписант, сторона этой сделки (signerOf), и только провайдеру подписи
 * (mock выпускает по ИИН «сертификат»); человеку значение не показывается. Раскрытие — от имени web: подписант раскрывает
 * собственные данные, оператор не подписывает, а сид стенда подписывает без входа. Нет ИИН — подписать нельзя.
 */
async function expectedSigner(dealId: string, userId: string, party: SignParty): Promise<{ fullName: string; iin: string }> {
  const revealed = await revealParties([userId], "CONTRACT", dealId, "system");
  const { fullName, iin } = signerOfParty(revealed.get(userId), party);
  if (!iin) return fail.validation(t.errors.signerIinMissing);
  return { fullName, iin };
}

/** Бюджет вызовов SIGEX в одном действии; у identity — свой дедлайн. Edge держит запрос 60 с. */
const START_BUDGET_MS = 25_000;
const COMPLETE_BUDGET_MS = 15_000;

const FAILED: Record<Extract<SigningResult, { status: "failed" }>["reason"], string> = {
  canceled: t.errors.signCanceled,
  expired: t.errors.signExpired,
  error: t.errors.signCheckFailed,
};

/** Сторона, которая может подписать документ ЭЦП сейчас: своей подписи ещё нет, шаг сделки её принимает. */
async function ecpSignerOf(user: CurrentUser, documentId: string): Promise<{ doc: LoadedDocument; party: SignParty }> {
  const { doc, party } = await signerOf(user, documentId);
  if (!missingOf(doc.kind, signingFlags(), party, signedParties(doc)).ecp) fail.conflict(t.errors.alreadySignedByYou);
  // Шаг сделки не тот (отменена, ещё не сдана): сессию у провайдера (QR eGov Mobile) не открываем.
  if (!(await dealAcceptsSignature(db, doc.dealId, doc.kind))) fail.conflict(t.errors.dealNotSignable);
  return { doc, party };
}

function signingContext(user: CurrentUser, doc: LoadedDocument, own: { signal: AbortSignal; expectedIin?: string }): SigningContext {
  // Регистрация тратит квоту: пока identity раскрывала ИИН или отвечал SIGEX, документ могли заменить, а сделку — отменить.
  const registrationDeps = async () => {
    await ecpSignerOf(user, doc.id);
    return { client: sigexClient(), pdf: () => originalPdfBytes(doc.id), signal: own.signal, actor: actorOf(user) };
  };
  return {
    ...own,
    // id без sigexRegisteredAt — PDF не загружен или его sha256 не сверен: подписи в такой регистрации не принимаются.
    sigexDocumentId: doc.sigexRegisteredAt ? doc.sigexDocumentId : null,
    rejectedSignIds: doc.sigexRejectedSignIds,
    usedSignatures: doc.signatures,
    ensureRegistered: async () => ensureRegistered(doc.id, await registrationDeps()),
    replaceRegistration: async (refused) => replaceRegistration(doc.id, refused, await registrationDeps()),
  };
}

/**
 * Сбой SIGEX → текст человеку. Причина и requestID — только в журнал: в тексте SIGEX бывает ИИН. `refuse` — вид отказа
 * SIGEX: на UNAVAILABLE экран сохраняет сессию, на VALIDATION предлагает начать заново.
 */
async function withSigexErrors<T>(documentId: string, refuse: (message: string) => never, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    if (!(e instanceof SigexError)) throw e;
    logger.warn("sigex: вызов не удался", { documentId, kind: e.kind, requestID: e.requestId, reason: e.sigexMessage && errorMessage(e.sigexMessage).slice(0, 200) });
    return e.kind === "rejected" ? refuse(t.errors.sigexRejected) : fail.unavailable(t.errors.sigexUnavailable);
  }
}

/** Начать подпись ЭЦП стороной сделки. Подписывается sha256 PDF, сохранённый в Document. */
export async function startSigning(user: CurrentUser, documentId: string, method: SignMethod): Promise<StartedSigning> {
  const signal = AbortSignal.timeout(START_BUDGET_MS);
  const { doc, party } = await ecpSignerOf(user, documentId);
  const { fullName, iin } = await expectedSigner(doc.dealId, user.id, party);
  const provider = signatureProvider();
  const ctx = signingContext(user, doc, { signal, expectedIin: iin });
  const input = { documentId, description: t.signingDescription(t.kinds[doc.kind], doc.number), sha256: doc.sha256, method, signer: { userId: user.id, fullName, iin } };
  const session = await withSigexErrors(documentId, fail.unavailable, () => provider.startSigning(input, ctx));
  await recordAudit(db, { actor: actorOf(user), action: "document.signing.started", entity: { type: "document", id: documentId }, scope: scopeOf(doc.dealId), meta: { method, provider: provider.name } });
  const qrImage = session.qrImage ?? (session.qrPayload ? await QRCode.toDataURL(session.qrPayload, { margin: 1, width: 288 }) : undefined);
  return { ...session, qrImage, provider: provider.name };
}

/** Готовая подпись SIGEX (`sign.*`): её принимают только от владельца ожидаемого ИИН, поэтому он раскрывается. */
function isReadySignature(sessionId: string): boolean {
  const session = parseSigexSession(sessionId);
  return session !== null && "sign" in session;
}

/**
 * Завершить подпись ЭЦП: сервер сам берёт подпись у провайдера и проверяет её (verify).
 * Подпись сохраняется только при valid и совпадении ИИН подписанта: ИИН сертификата сверяет identity (VerifySignerIin — с ИИН
 * личности или подписанта стороны, без раскрытия). Подпись SIGEX, которую ARNA не приняла, отмечается отвергнутой: регистрация
 * остаётся, а эта подпись больше не предлагается. Одна подпись закрывает одну сторону. Двойное нажатие — одна запись.
 * Документ подписан полностью — deal-core.onDocumentSigned в той же транзакции.
 */
export async function completeSigning(user: CurrentUser, input: { documentId: string; sessionId: string }): Promise<{ fullySigned: boolean }> {
  const signal = AbortSignal.timeout(COMPLETE_BUDGET_MS);
  const { doc, party } = await signerOf(user, input.documentId);
  // Подпись записана, а ответ потерялся: повтору провайдер не нужен (его сбой не должен скрыть готовую подпись).
  if (signedParties(doc).ecp.includes(party)) fail.conflict(t.errors.alreadySignedByYou);
  const provider = signatureProvider();
  const expectedIin = provider.name === "sigex" && isReadySignature(input.sessionId) ? (await expectedSigner(doc.dealId, user.id, party)).iin : undefined;
  const ctx = signingContext(user, doc, { signal, expectedIin });

  const result = await withSigexErrors(doc.id, fail.validation, () => provider.getResult(input.sessionId, ctx));
  if (result.status === "pending") return fail.conflict(t.errors.pending);
  if (result.status === "failed") return fail.validation(FAILED[result.reason]);

  const { signId, cert } = result;
  const refuse = async (reason: string): Promise<never> => {
    if (signId !== undefined && ctx.sigexDocumentId) await rejectSigexSignature(doc.id, { sigexDocumentId: ctx.sigexDocumentId, signId, reason, actor: actorOf(user) });
    return fail.validation(reason);
  };
  const verified = await provider.verify({ cms: result.cms, sha256: doc.sha256, cert });
  if (!verified.valid) return refuse(verified.reason);
  const { certIin } = verified;
  if (!certIin || !(await verifySignerIin(user.id, certIin, party))) return refuse(t.errors.otherSigner);

  return afterCommit(doc, await transaction(async (tx) => {
    const { sha256, have, rejectedSignIds, usedSignatures } = await lockedState(tx, doc);
    if (have.ecp.includes(party)) fail.conflict(t.errors.alreadySignedByYou);
    if (signId !== undefined && rejectedSignIds.includes(signId)) fail.validation(t.errors.sessionStale);
    // Подпись годная, но уже записана за другую сторону: не отвергается, этой стороне нужна своя.
    if (usedSignatures.some((used) => isSameSignature(used, verified))) fail.validation(t.errors.sessionStale);
    try {
      await tx.signature.create({
        data: {
          documentId: doc.id,
          userId: user.id,
          party,
          method: result.method,
          signedSha256: sha256,
          // CMS SIGEX несёт сертификат с открытым ИИН; у мока ИИН внутри уже запечатан.
          signature: provider.name === "sigex" ? encryptPii(result.cms) : result.cms,
          certSubject: verified.certSubject,
          certSerial: verified.certSerial,
          certIinLast4: last4(certIin),
          verified: true,
          signedAt: verified.signedAt,
        },
      });
    } catch (e) {
      if (isUniqueViolation(e)) fail.conflict(t.errors.alreadySignedByYou);
      throw e;
    }
    await recordAudit(tx, {
      actor: actorOf(user),
      action: "document.signature.added",
      entity: { type: "document", id: doc.id },
      scope: scopeOf(doc.dealId),
      after: { party, method: result.method, signedSha256: sha256, certSerial: verified.certSerial },
      meta: cert && { certIssuer: errorMessage(cert.issuer) },
    });
    return afterSignature(tx, doc, user, party);
  }));
}
