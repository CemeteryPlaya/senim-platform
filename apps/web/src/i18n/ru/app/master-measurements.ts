// Тексты «Замеров» мастера нового интерфейса: выезды на замер до оферты — сценарий «Замер мастером», флаг
// preContractFlows (по умолчанию выключен). Правила зоны мастера (`master.ts`, тест `master-words.test.ts`): другая
// сторона — «покупатель»; нет слов «заказчик», «клиент», «отклик», «договор», «выплата», «платформа».
import { requests } from "../requests";
import { executor } from "../executor";

export const masterMeasurements = {
  metaTitle: requests.measurements.metaTitle,
  title: requests.measurements.title,
  back: "Главная",
  awaiting: {
    title: requests.measurements.awaitingTitle,
    body: "Покупатель выбрал ваше предложение. Договоритесь о времени и назначьте выезд.",
    action: requests.executorRequest.schedule,
  },
  list: {
    title: requests.measurements.listTitle,
    chipsLabel: executor.measurements.chipsLabel,
    chips: executor.measurements.chips,
    chip: (label: string, n: number) => `${label} · ${n}`,
    empty: { title: requests.measurements.emptyTitle, body: "Когда покупатель выберет ваше предложение, замер появится здесь." },
    emptyFilter: executor.measurements.emptyFilter,
    finalPrice: requests.measurements.finalPrice,
    fee: (amount: string) => `${requests.measurements.fee}: ${amount}`,
  },
  status: requests.measurementStatus,
} as const;
