import "server-only";
import type { Segment } from "@/generated/prisma/enums";
import type { CurrentUser } from "./session";

// Публичный API модуля identity. Другие модули импортируют только отсюда.
export {
  actorOf,
  becomeClient,
  endSession,
  getAccessToken,
  getCurrentUser,
  getShellUser,
  needsSecondFactor,
  requireUser,
  requireConsentSubject,
  signOutEverywhere,
  switchRole,
  type CurrentUser,
} from "./session";
export {
  confirmTotpEnrollment,
  otpauthUrl,
  requireMfaUser,
  requireRecentMfa,
  startTotpEnrollment,
  verifySecondFactor,
  type TotpEnrollment,
} from "./mfa";
export { identityClientIp } from "./remote";
export { newSessionToken, sessionCookieName, sessionCookieOptions } from "./session-cookie";
export { STAFF_ROLES, SWITCHABLE_ROLES, SWITCH_ROLE_PATH, canGrant, isStaffRole, isWorkingMaster, parseSwitchableRole, roleToSwitch, switchRoleHref, switchTargets } from "./roles";
export { hasOpenOrders, mayActAsBuyer } from "./one-role";
export { requestOtp, verifyOtp, type OtpRequested, type OtpVerified } from "./otp";
export { needsEmail, requestEmailCode, verifyEmailCode, type EmailCodeRequested } from "./email";
export { isCodeTooOften, isEmailCodeAlreadySent, isEmailCodeExpired } from "./remote-errors";
export {
  projectSeedPerson,
  resetStand,
  seedIdentityBankConsents,
  seedIdentityUsers,
  seedPartyColumns,
  type SeedBankConsent,
  type SeedConsentProof,
  type SeedKyc,
  type SeedPartyInput,
  type SeedPerson,
} from "./seed";
export { projectPerson, projectUser } from "./projection";
export { authorize, can, type ActionOn, type Resource } from "./rbac";
export { CONSENT_PATH, EXECUTOR_REGISTRATION_PATH, LOGIN_PATH, MFA_PATH, consentHref, loginHref, mfaHref, safeReturnTo } from "./return-to";
export { consentDocument, consentTextSha256, needsConsent, type ConsentKindName, type GrantedConsent } from "./consent-text";
export {
  CONSENT_VERSION_CHANGED,
  REVOCATION_REASON_MAX,
  REVOCATION_REASON_MIN,
  bankConsentsOf,
  consentRevocationQueue,
  getMyData,
  grantBankConsent,
  grantPdConsent,
  resolveConsentRevocation,
  revocationDecisionSchema,
  revokePdConsent,
  type ActiveConsent,
  type MyData,
  type RevocationDecision,
  type RevocationQueueItem,
  type RevocationStatusName,
  type RevocationView,
} from "./consent";
export { formatPhone, parsePhone, type Phone } from "./phone";
export { binIinKindFor, isValidBin, isValidIin, type BinIinKind } from "./kz-id";
export { firstName, givenNameOf, isValidFullName, normalizeFullName, operatorNameOf, publicSignatureOf } from "./full-name";
export {
  CLIENT_IDENTITY_MISSING,
  IDENTITY_REQUIRED,
  canCorrectIdentity,
  hasClientIdentity,
  identityRequired,
  isPersonError,
  recordPersonIdentity,
  requirePersonIdentity,
  type PersonIdentity,
  type PersonRefusal,
} from "./person-identity";
export { needsName } from "./introduction";
export { DISPLAY_NAME_MAX, displayNameField, nameOf, setOwnDisplayName } from "./display-name";
export { INSTAGRAM_MAX, contactsInputSchema, emailField, instagramField, type ContactsInput } from "./instagram";
export { getOwnContacts, updateContacts, type OwnContacts } from "./contacts-profile";
export { ibanField, normalizeIban, parseKzIban, type IbanCheck } from "./iban";
export { getOwnPayout, payoutInputSchema, setPayoutIban, type OwnPayout, type PayoutInput } from "./payout";
/**
 * Открытые ИИН/БИН и IBAN — только сервер (договор, расписка, подпись, выплата, файл реестра субмерчантов): не логировать
 * и не показывать. Исключение — revealForOperator: ИИН на экране оператора по его нажатию (ADR-021). Действующее лицо revealParties обязательно: на пути пользователя — сам пользователь (его сессия, у
 * оператора — второй фактор в identity); "system" — только системные пути без пользователя (выпуск оферты, mock-подпись,
 * фоновая выплата). revealForRegistry — только оператор (ADR-017).
 */
export {
  revealForOperator,
  revealForRegistry,
  revealParties,
  verifySignerIin,
  type PartyDetails,
  type RevealActor,
  type RevealPurposeName,
  type SigningSideName,
} from "./reveal";
export { kycView, type KycState } from "./kyc-policy";
export {
  KYC_MAX_FILES,
  KYC_REASON_MAX,
  KYC_REASON_MIN,
  getOwnKyc,
  kycDecisionSchema,
  kycQueue,
  kycQueueCount,
  kycReviewSchema,
  kycSubmitSchema,
  reviewKyc,
  submitKycDocuments,
  type KycDecision,
  type KycDocument,
  type KycQueueItem,
  type KycReviewInput,
  type KycSubmitInput,
  type OwnKyc,
} from "./kyc";
export { addressFields, refineSigner, signerFields, signerOf } from "./registration-schema";
export {
  executorRegistrationSchema,
  getMyRegistration,
  registerExecutor,
  reviewExecutorRegistration,
  provisionExecutor,
  type ProvisionExecutorInput,
  type ExecutorRegistrationInput,
  type ExecutorSigner,
  type MyRegistration,
} from "./registration";

export type RegistrationDecision = { approve: true; segment: Segment } | { approve: false; reason: string };

/** operator → identity: решение по регистрации исполнителя (реализация — reviewExecutorRegistration). */
export type ReviewExecutorRegistration = (
  operator: CurrentUser,
  profileId: string,
  decision: RegistrationDecision,
  /** Время подачи анкеты, по которой принято решение (`ExecutorProfile.submittedAt`). */
  submittedAt?: Date,
) => Promise<void>;

export const jobHandlers = {} as const;
