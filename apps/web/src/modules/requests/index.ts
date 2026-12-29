import "server-only";

// Публичный API модуля requests: заявки (тендер и прямой запрос), отклики, торг → оферта (путь ТЗ, ADR-009),
// сценарии до договора — выбор, замер, проект, залог, замерщик площадки (ADR-005, только при флаге preContractFlows).
// Каждая функция принимает CurrentUser и сама проверяет права (IDOR: чужое — «не найдено»).
export {
  cancelRequest,
  DELETED_DRAFT,
  deleteDraft,
  executorTarget,
  getClientRequest,
  getDraft,
  likeTarget,
  listMyRequests,
  publishRequest,
  saveDraftStep,
  sendToAll,
  type ClientRequest,
  type Draft,
} from "./drafts";
export { repeatRequest, type RepeatedRequest } from "./repeat";
export { getDealAddress, setDealAddress, type DealAddress } from "./deal-address";
export { getRequestContent, getRequestDesignFiles, setRequestFileHidden, type DesignFileView, type RequestContent } from "./design-files";
export { buyerHistory, type BuyerHistory, type BuyerHistoryRow, type BuyerHistoryState } from "./buyer-history";
export {
  chooseOffer,
  getIncomingRequest,
  getOfferForClient,
  listIncomingRequests,
  listOffers,
  sendOffer,
  withdrawOffer,
  type IncomingListItem,
  type IncomingRequest,
  type OfferDetail,
  type OfferListItem,
} from "./offers";
export { declineInvitation, invitationsOfExecutor, inviteExecutor, listInvitations, type InvitationView } from "./invitations";
export { listMyOffers, type MyOfferItem } from "./my-offers";
export { myOfferStates, type OfferPriceState } from "./offer-prices";
export { geocodeAddress, geocodeSchema, type Geocoder, type GeocodePrecision, type GeocodeResult } from "./geocoder";
export { acceptPrice, getNegotiation, proposePrice, withdrawPrice, type NegotiationView } from "./negotiation";
export { currentMasterPrice } from "./negotiation-state";
import { eraseDeletedDrafts, JOB_ERASE_DELETED_DRAFTS } from "./drafts";
import { JOB_MEASUREMENT_REMINDER, remindMeasurement } from "./measurements";

export { JOB_ERASE_DELETED_DRAFTS };

export {
  agreeToContract,
  completeMeasurement,
  listAwaitingMeasurement,
  listMyMeasurements,
  measurementNoDeal,
  onContractSigned,
  scheduleMeasurement,
  type MeasurementListItem,
} from "./measurements";
export { onDealCancelled, onDealSigned, requestsPort } from "./deal-hooks";
export { activePreContractFlow, newRequestPath, PRE_CONTRACT_FLOW_KEY, setPreContractFlow, setPreContractFlowSchema } from "./flow-setting";
export { approveProject, requestProjectChanges, submitProject, type ProjectVersion } from "./projects";
export { confirmDeposit, markDepositPaid } from "./deposits";
export {
  assignSiteMeasurer,
  completeSiteMeasurement,
  getSiteMeasurement,
  listAwaitingSiteMeasurer,
  listMySiteMeasurements,
  type SiteMeasurementView,
} from "./site-measurements";
export { allowOfferRetry, listRetryCandidates } from "./retries";
export { getFlowProgress, type FlowProgress } from "./progress";
export { segmentPriceHints, type PriceHint, type SegmentPriceHints } from "./price-hints";
export type { PriceRange } from "./price-range";
export type { PreContractView } from "./pre-contract";
export * from "./flows";
export * from "./pre-contract-schema";
export * from "./schema";
export { INVITATION_TRANSITIONS, MEASUREMENT_TRANSITIONS, OFFER_TRANSITIONS, PROPOSAL_TRANSITIONS, REQUEST_TRANSITIONS } from "./transitions";

export const jobHandlers = { [JOB_MEASUREMENT_REMINDER]: remindMeasurement, [JOB_ERASE_DELETED_DRAFTS]: eraseDeletedDrafts } as const;
