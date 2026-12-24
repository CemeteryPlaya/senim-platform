import "server-only";
import type { DocumentsPort } from "@/modules/deal-core";
import { createAcceptanceAct, createContract, withdrawContract } from "./issue";
import { sendEmail } from "@/modules/notifications";
import { createEmailSignedActHandler, EMAIL_ACT_JOB, partyEmail } from "./email";
import { signedCopyForEmail } from "./read";

// Публичный API модуля documents: оферта, акт приёмки, выписка, расписка (PDF и версии), подписи
// (собственноручная и ЭЦП), подписанные ссылки и отправка акта на e-mail.
export type * from "./signature";
export type { CompleteSigning, CreateAcceptanceAct, CreateContract, CreatedDocument } from "./contracts";
export { isSigningSessionId, signatureProvider } from "./providers";
export { checkSignatureConfig } from "./providers/sigex-config";
export { createAcceptanceAct, createAcceptanceActIssuedAt, createContract, createContractIssuedAt, ensureMoneyStatement, withdrawContract } from "./issue";
export { completeSigning, signByHand, startSigning, type HandSignatureInput } from "./signing";
export {
  createReleaseReceipt,
  getDocumentPdf,
  getSharedDocumentPdf,
  LINK_TTL_HOURS,
  listDealDocuments,
  readDealDocuments,
  readDealSubject,
  openSharedDocument,
  shareDocument,
  type DealSubject,
  type PdfVariant,
  type SharedDocumentView,
} from "./read";
export { HAND_IMAGE_MAX_BYTES } from "./hand-image";
// Рендер PDF по описанию (кириллица, колонтитул): служебные файлы вне документов сделки — тестовые сканы сида.
export { renderPdf } from "./pdf/render";
export type { PdfSpec } from "./pdf/spec";
export type { SubjectRow } from "./templates/subject";
export type { PartySignaturesView, SharedLink, SigningDocumentView, StartedSigning } from "./views";

/** Реализация порта документов deal-core: регистрируется в src/instrumentation.ts (и в точках сборки задач и сида). */
export const documentsPort: DocumentsPort = { createContract, createAcceptanceAct, withdrawContract };

export const jobHandlers = {
  [EMAIL_ACT_JOB]: createEmailSignedActHandler({ send: (m) => sendEmail(m), emailOf: partyEmail, signedCopy: signedCopyForEmail }),
} as const;
