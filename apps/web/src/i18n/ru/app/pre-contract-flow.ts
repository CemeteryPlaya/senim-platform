// Этапы заявки сценария до оферты на карточке сделки нового интерфейса (флаг preContractFlows, по умолчанию выключен).
// Видят обе стороны, поэтому слова — общие: «оферта», «мастер», «замерщик»; нет «договор», «отклик», «исполнитель»,
// «заказчик», «платформа» (тесты слов покупателя и мастера). Шаги и сценарии — те же, что FLOW_STEPS модуля requests.
import type { FlowStep } from "@/modules/requests/client";
import type { PreContractFlow } from "@/generated/prisma/enums";
import { preContract } from "../pre-contract";

export const preContractFlow = {
  title: preContract.progressLabel,
  flow: preContract.flowLabel,
  flows: {
    EXECUTOR_MEASURE: "Замер мастером",
    PLATFORM_MEASURER: "Замер замерщиком сервиса",
    CONTRACT_FIRST: "Оферта до замера",
    MEASURE_DEPOSIT: "Залог за замер",
    SELF_MEASURE: "Онлайн-замер",
  } satisfies Record<PreContractFlow, string>,
  /** Шаги v1 (`ru.requests.pre.steps`), кроме слов, которых в v2 нет: «замер площадки» и «договор». */
  steps: {
    ...preContract.steps,
    siteMeasure: "Замер замерщиком",
    contract: "Оферта",
  } satisfies Record<FlowStep, string>,
} as const;
