// Тексты нового интерфейса (v2). Каждая часть — свой файл в этой папке.
import { admin } from "./admin";
import { buyer } from "./buyer";
import { buyerGuides } from "./buyer-guides";
import { buyerPreContract } from "./buyer-pre-contract";
import { chat } from "./chat";
import { deal } from "./deal";
import { guest } from "./guest";
import { guides } from "./guides";
import { kit } from "./kit";
import { login } from "./login";
import { measurer } from "./measurer";
import { master } from "./master";
import { masterDeal } from "./master-deal";
import { masterDispute } from "./master-dispute";
import { masterGuides } from "./master-guides";
import { masterMoney } from "./master-money";
import { masterOffer } from "./master-offer";
import { masterPreContract } from "./master-pre-contract";
import { masterCompany } from "./master-company";
import { masterFinance } from "./master-finance";
import { masterMeasurements } from "./master-measurements";
import { masterPortfolio } from "./master-portfolio";
import { masterProfile } from "./master-profile";
import { masterRegister } from "./master-register";
import { masterRequests } from "./master-requests";
import { masterSteps } from "./master-steps";
import { offer } from "./offer";
import { onboarding } from "./onboarding";
import { operator } from "./operator";
import { operatorDeals } from "./operator-deals";
import { operatorDisputes } from "./operator-disputes";
import { operatorQueues } from "./operator-queues";
import { operatorSettings } from "./operator-settings";
import { preContractFlow } from "./pre-contract-flow";
import { profile } from "./profile";
import { requestCard } from "./request-card";
import { requests } from "./requests";
import { shell } from "./shell";

export const app = {
  admin,
  buyer,
  buyerGuides,
  buyerPreContract,
  chat,
  deal,
  guest,
  guides,
  kit,
  login,
  measurer,
  master,
  masterDeal,
  masterDispute,
  masterGuides,
  masterMoney,
  masterOffer,
  masterPreContract,
  masterCompany,
  masterFinance,
  masterMeasurements,
  masterPortfolio,
  masterProfile,
  masterRegister,
  masterRequests,
  masterSteps,
  offer,
  onboarding,
  operator,
  operatorDeals,
  operatorDisputes,
  operatorQueues,
  operatorSettings,
  preContractFlow,
  profile,
  requestCard,
  requests,
  shell,
} as const;
