import "server-only";

// Публичный API модуля operator. Каждая функция сервиса проверяет роль OPERATOR сама;
// экраны дополнительно вызывают requireUser("OPERATOR").
export { searchAudit, type AuditRow } from "./audit-log";
export { decideConsentRevocation, revocationQueue, type RevocationCard } from "./consents";
export type { AuditView } from "./audit-view";
export { getOperatorDeal, listOperatorDeals, searchOperatorDeals, type DealDocument, type JournalRow, type OperatorDeal, type OperatorDealRow, type ReleasePackage } from "./deals";
export { awaitsBankAfterDispute } from "./settlement";
export { getDisputeCard, listDisputes, previewDisputeSplit, resolveDispute } from "./disputes";
export { addExecutor, changeSegment, getExecutorCard, listExecutors, listRegistrationQueue, reviewRegistration } from "./executors";
export { checkIdentity, type IdentityCheck } from "./identity-check";
export {
  addFurnitureType,
  furnitureTypeNameTaken,
  listFurnitureTypes,
  lockFurnitureTypes,
  moveFurnitureType,
  renameFurnitureType,
  setFurnitureTypeActive,
} from "./furniture-types";
export { kycQueue, kycQueueCount, kycQueueSize, kycReviewSchema, reviewKyc, type KycDecision, type KycDocument, type KycQueueItem, type KycReviewInput } from "./kyc";
export {
  confirmBankOperation,
  confirmBankOperationWithScan,
  failBankOperation,
  isManualType,
  listFailedMoney,
  listMoneyQueue,
  retryBankOperation,
  saveBankDocument,
  type ManualOperationType,
  type MoneyQueueItem,
} from "./money";
export { buildCsv, buildIncomeCsv, buildReport, incomeReport, type OperationTotal, type StatusTotal } from "./report";
export { addMaterialPrice, changeMaterialPrice, listMaterialPrices, setMaterialPriceActive, type MaterialPriceRow } from "./material-prices";
export { getOperatorRequest, listStaleRequests } from "./requests";
export { platformSettings, type PlatformSettings } from "./settings";
export {
  buildSubmerchantsXlsx,
  listSubmerchants,
  SUBMERCHANT_COLUMNS,
  SUBMERCHANT_SHEET,
  type SubmerchantListItem,
  type SubmerchantRow,
} from "./submerchants";
export * from "./schemas";

export const jobHandlers = {} as const;
