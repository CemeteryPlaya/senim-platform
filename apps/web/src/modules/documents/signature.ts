import type { SignMethod } from "@/generated/prisma/enums";

/**
 * Подпись ЭЦП НУЦ РК. Подписывается sha256 PDF-документа, а не JSON условий.
 *  - mock: имитация для разработки и стенда (в prod запрещена — env.ts);
 *  - sigex: eGov Mobile (QR или ссылка на телефоне) через SIGEX (providers/sigex.ts).
 * Сервер сам берёт подпись у провайдера и проверяет её (verify), не доверяя клиенту.
 */

/** Кто должен подписать: iin — ИИН, с которым сервер сверит сертификат (мок по нему выпускает «сертификат»; без него — сертификат без ИИН). */
export type Signer = { userId: string; fullName: string; iin?: string };

/** Сертификат подписи, как его вернул SIGEX. Недостающие сроки — Invalid Date: verify такую подпись не примет. */
export type SignedCert = {
  /** Только ФИО, без ИИН. */
  subjectName: string;
  serial: string;
  /** 12 цифр; нет — ИИН в сертификате не распознан. */
  iin?: string;
  issuer: string;
  validFrom: Date;
  validUntil: Date;
  /** Метка времени (TSP); без неё — время приёма у SIGEX, и подпись не принимается. */
  signedAt: Date;
  ocspGood: boolean;
  hasTimestamp: boolean;
  /** Ключ юридического лица (или владелец не определён): стороны подписывают личной ЭЦП. */
  organization: boolean;
};

/**
 * Чем подпись отличается от другой подписи того же документа: сертификат и метка времени. Документ у SIGEX один на обе стороны,
 * а подписант у них может быть один (ADR-003), но одна подпись закрывает ровно одну сторону.
 */
export type SignatureKey = { certSerial: string; signedAt: Date };
/** Date и столбец timestamp(3) хранят целые миллисекунды: время после записи в базу то же. */
export const isSameSignature = (a: SignatureKey, b: SignatureKey): boolean => a.certSerial === b.certSerial && a.signedAt.getTime() === b.signedAt.getTime();

/** Что провайдеру нужно от документа и действия (собирает signing.ts); мок контекст не использует. */
export type SigningContext = {
  /** Документ у SIGEX зарегистрирован, PDF загружен. Может потратить регистрацию из месячной квоты. */
  ensureRegistered(): Promise<{ sigexDocumentId: string; rejectedSignIds: readonly number[] }>;
  /**
   * SIGEX точно отказал в чтении этой регистрации (документа у него нет): одна новая вместо неё, в пределах лимита сделки.
   * `cause` — отказ SIGEX, для аудита.
   */
  replaceRegistration(refused: { sigexDocumentId: string; cause: unknown }): Promise<{ sigexDocumentId: string; rejectedSignIds: readonly number[] }>;
  /** Текущая регистрация документа: null — нет или не доведена до конца. */
  sigexDocumentId: string | null;
  /** Подписи этой регистрации, которые ARNA уже отвергла. */
  rejectedSignIds: readonly number[];
  /** Подписи, уже записанные за стороны этого документа: второй раз не предлагаются. */
  usedSignatures: readonly SignatureKey[];
  /** ИИН ожидаемого подписанта: при начале подписи — всегда, при завершении — только для готовой подписи (`sign.*`). */
  expectedIin?: string;
  /** Общий бюджет времени действия на вызовы провайдера. */
  signal: AbortSignal;
};

export type SigningSession = {
  sessionId: string;
  method: SignMethod;
  /** Для EGOV_QR мока: данные, из которых signing.ts рисует QR-код. */
  qrPayload?: string;
  /** Для EGOV_QR: QR-код картинкой (data:image/png) — показывать в <img>. */
  qrImage?: string;
  /** Для EGOV_QR: ссылка, которая открывает eGov Mobile на этом телефоне. */
  mobileLink?: string;
  expiresAt: Date;
  /** Подпись этого человека уже есть у провайдера: QR не нужен, осталось «Я подписал». */
  ready?: boolean;
};

export type SigningResult =
  | { status: "pending" }
  | {
      status: "signed";
      cms: string;
      /** Способ, которым подписали (сохраняется в Signature.method). */
      method: SignMethod;
      cert?: SignedCert;
      /** Номер подписи у SIGEX: по нему отвергнутая подпись больше не предлагается. */
      signId?: number;
    }
  | { status: "failed"; reason: "canceled" | "expired" | "error" };

export type VerifiedSignature =
  | {
      valid: true;
      certSubject: string;
      certSerial: string;
      /** ИИН из сертификата целиком: сервер сверяет его с ИИН стороны. Нет ИИН — подпись ничья. */
      certIin?: string;
      signedAt: Date;
    }
  /** reason — готовый текст отказа для человека. */
  | { valid: false; reason: string };

export interface SignatureProvider {
  readonly name: "mock" | "sigex";
  /** description — что подписант увидит в приложении («Договор подряда № Д-0014/2026»); собирает сервис из ru.documents. */
  startSigning(input: { documentId: string; description: string; sha256: string; method: SignMethod; signer: Signer }, ctx: SigningContext): Promise<SigningSession>;
  /** Сессия не этого документа или прежней регистрации — AppError «сессия устарела». */
  getResult(sessionId: string, ctx: SigningContext): Promise<SigningResult>;
  /**
   * Можно ли принять подпись. Мок сверяет и хэш документа; sigex судит только о сертификате (cert): что подписан этот
   * документ, следует из регистрации (sha256 PDF сверен при загрузке) и сессии (getResult), CMS он не разбирает.
   */
  verify(input: { cms: string; sha256: string; cert?: SignedCert }): Promise<VerifiedSignature>;
}
