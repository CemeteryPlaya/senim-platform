// Тексты доофертных шагов покупателя (сценарии до оферты, флаг preContractFlows, по умолчанию выключен): карточка заявки
// (замер помещения, залог за выезд, замер мастером, итоговая цена, проект, согласие на оферту, «сделка не состоится»),
// предложение мастера («Выбрать и перейти к замеру») и онлайн-замер в мастере заявки. Правила зоны покупателя
// (`buyer-words.test.ts`): другая сторона — «мастер»; нет слов «договор», «отклик», «исполнитель», «заказчик», «комиссия»,
// «эскроу», «платформа», «выплата», «Защита сделки»; покупатель платит цену без доплат. В v1 те же шаги — `ru.requests.pre`
// и `ru.requests.request` (там «договор», «исполнитель», «отклик»), поэтому тексты здесь свои; совпадающие — ссылками на v1.
import type { FlowStep } from "@/modules/requests/client";
import { preContract } from "../pre-contract";
import { requests } from "../requests";

const v1 = requests.request;
const project = preContract.project;

export const buyerPreContract = {
  /** Пометка у предложений: по чьим размерам считали цену (как `SizesBasis` v1). */
  sizes: {
    site: "По точным размерам замерщика",
    self: "По вашим размерам",
  },
  /** Строки «Что в заявке» о замере помещения замерщиком (как `siteRows` v1). */
  site: {
    sizes: preContract.site.sizes,
    notes: preContract.site.notes,
    measuredAt: preContract.site.measuredAt,
    /** Замерщик назначен (сценарий «Замер замерщиком сервиса»). */
    assigned: "Замерщик назначен. Он свяжется с вами через оператора и договорится о времени.",
  },
  /** «Дальше» у пришедших предложений: шаг сценария после выбора мастера. */
  offersNext: (step: string) => `Выберите мастера — затем ${step}`,
  nextStep: {
    deposit: "залог за выезд",
    measure: "замер",
    project: "утверждение проекта",
    contract: "оферта",
    work: "сделка",
  } satisfies Partial<Record<FlowStep, string>>,

  now: {
    chosen: {
      title: (whomGen: string) => `Вы выбрали ${whomGen}`,
      body: "Договоритесь о замере в переписке — мастер назначит время.",
      bodyDeposit: "Мастер подтвердил залог. Он назначит замер.",
      next: "После замера — итоговая цена",
    },
    deposit: {
      title: preContract.deposit.title,
      body: (amount: string) =>
        `Внесите залог ${amount} напрямую мастеру — договоритесь о способе в переписке. Залог учитывается в цене оферты. Если мастер не приедет, залог возвращается.`,
      marked: "Вы отметили залог. Ждём подтверждения мастера.",
      next: "Затем — замер",
    },
    scheduled: {
      title: v1.scheduledTitle,
      body: (when: string) => `Мастер приедет ${when}.`,
      next: "После замера — итоговая цена",
    },
    projectWait: {
      title: "Мастер готовит проект",
      body: "Проект — материалы, расшифровка стоимости, срок и гарантия. Вы утвердите его или попросите изменить.",
      next: "После утверждения — оферта",
    },
    projectReview: {
      title: "Проверьте проект",
      body: "После утверждения — согласие на оферту.",
      next: "После утверждения — оферта",
    },
    projectChanges: {
      title: "Ждём новую версию проекта",
      body: "Мастер увидит ваш комментарий и пришлёт новую версию.",
    },
    agree: {
      title: "Согласие на оферту",
      body: "Проверьте итоговую стоимость. Согласитесь — будет создана сделка с офертой.",
      next: "Затем — подпись оферты и оплата",
    },
  },

  /** Согласие на оферту по итоговой цене (как `AgreePanel`, `ContractTerms`, `ContractSummary`, `AgreeForm` v1). */
  agree: {
    title: "Итоговая стоимость",
    offerFirst: (price: string, min: string, max: string) =>
      `Цена оферты — ${price} по предложению мастера, с допуском ±15 % (от ${min} до ${max}). После замера и утверждения проекта цена фиксируется.`,
    projectPrice: "Цена утверждённого проекта",
    price: requests.offer.price,
    finalPrice: v1.finalPrice,
    payment: v1.paymentTz,
    submit: v1.agree,
    /**
     * У покупателя без ФИО и ИИН кнопка открывает окно с их полями: строка над полями — ru.app.offer.identity.lead, подписи
     * полей и отказы — ru.identity.clientIdentity.
     */
    identity: {
      title: "Согласие на оферту",
      submit: "Согласиться",
    },
  },

  /** Итог замера мастером (как `MeasuringPanel` v1). */
  measured: {
    title: v1.measuredTitle,
    finalPrice: v1.finalPrice,
    result: "Итог замера",
  },

  project: {
    title: "Проект мебели",
    version: project.version,
    status: { SUBMITTED: "Ждёт вашего решения", APPROVED: project.status.APPROVED, CHANGES_REQUESTED: project.status.CHANGES_REQUESTED },
    materials: project.materials,
    totalRow: project.totalRow,
    durationRow: project.durationTile,
    warrantyRow: project.warrantyTile,
    comment: project.yourComment,
    tolerance: (min: string, max: string) =>
      `Допуск оферты ±15 %: от ${min} до ${max}. Если цена выходит за допуск, любая сторона выходит из сделки без штрафа.`,
    approvedAfterOffer: "Цена проекта зафиксирована в пределах допуска оферты.",
    leadAfterOffer: "Проверьте проект: цена в пределах допуска оферты фиксируется при утверждении.",
    approve: project.approve,
    approveDialog: {
      title: project.approveConfirmTitle,
      body: "Итоговая цена проекта станет ценой оферты.",
      bodyAfterOffer: "Цена проекта будет зафиксирована в пределах допуска оферты.",
      action: "Да, утвердить",
    },
    approved: "Проект утверждён",
    changes: {
      action: project.changes,
      title: "Что изменить в проекте",
      description: "Мастер увидит комментарий и пришлёт новую версию.",
      label: project.changesComment,
      submit: project.sendChanges,
      done: "Комментарий отправлен мастеру",
    },
  },

  deposit: {
    mark: "Я внёс залог мастеру напрямую",
    dialog: {
      title: preContract.deposit.markConfirmTitle,
      body: "Мастер подтвердит получение. Сервис только отмечает шаги — деньги идут напрямую мастеру.",
      action: preContract.deposit.markConfirm,
    },
    done: "Залог отмечен",
  },

  noDeal: {
    action: v1.noDeal,
    dialog: {
      title: v1.noDealConfirmTitle,
      body: "Предложение мастера будет отклонено, заявка снова откроется для других мастеров.",
      fee: (fee: string) => `По условиям предложения вы оплачиваете выезд на замер — ${fee} напрямую мастеру.`,
      action: "Да, отказаться",
    },
    done: "Отмечено: сделка не состоится",
  },

  /** Предложение мастера на доофертном пути: предварительная цена, условия замера, выбор без торга. */
  offer: {
    price: requests.offer.price,
    measurement: requests.offer.measurement,
    terms: {
      FREE: requests.terms.FREE,
      INCLUDED: requests.terms.INCLUDED,
      FEE_IF_NO_DEAL: (fee: string) => `Выезд на замер ${fee}, если сделка не состоится (оплата напрямую мастеру)`,
    },
    now: {
      choose: { title: (price: string) => `Предварительная цена: ${price}`, body: requests.offer.priceNote },
      chosen: { title: "Вы выбрали этого мастера", body: "Следующие шаги — на странице заявки." },
      declined: { title: "Выбран другой мастер", body: "Вы выбрали другого мастера или сделка не состоялась." },
      closed: { title: "Предложение больше не действует", body: "Заявка закрыта или отменена." },
    },
    choose: {
      label: requests.offer.choose,
      labelNoVisit: "Выбрать этого мастера",
      dialog: {
        title: (whomGen: string) => `Выбрать ${whomGen}?`,
        body: "Мастер договорится с вами о замере в переписке. Выбрать другого мастера можно будет, только если после замера сделка не состоится.",
        bodyNoVisit: "Дальше вы пройдёте шаги заявки с этим мастером. Другие предложения будут отклонены.",
        action: requests.offer.chooseConfirm,
      },
      done: "Мастер выбран",
    },
    toRequest: "Открыть заявку",
  },

  /** Онлайн-замер в мастере заявки (сценарий «Онлайн-замер»): размеры и фото стены с рулеткой обязательны. */
  wizard: {
    lead: "Мастера посчитают цену по вашим размерам. По оферте мастер сверит размеры на месте.",
    howTitle: preContract.selfMeasure.howTitle,
    how: [
      preContract.selfMeasure.how[0],
      preContract.selfMeasure.how[1],
      "Сфотографируйте стену с разложенной рулеткой: так мастер проверит размеры.",
      preContract.selfMeasure.how[3],
    ],
    sizeRequired: {
      widthCm: "Укажите ширину — она нужна для онлайн-замера",
      heightCm: "Укажите высоту — она нужна для онлайн-замера",
      depthCm: "Укажите глубину — она нужна для онлайн-замера",
    },
    roomLead: preContract.selfMeasure.roomHint,
    photosRequired: preContract.selfMeasure.photosRequired,
  },

  errors: {
    changed: "Пока вы смотрели, шаг заявки изменился. Проверьте страницу",
    notFound: "Не нашли заявку или предложение. Обновите страницу",
    failed: "Не получилось. Проверьте данные и попробуйте ещё раз",
  },
} as const;
