// Тексты доофертных шагов на экране заявки мастера (сценарии до оферты, флаг preContractFlows, по умолчанию выключен):
// условия замера в предложении, залог за выезд, замер, итоговая цена, «замер без сделки», проект, ожидание согласия
// покупателя. Правила зоны мастера (`master.ts`, тест `master-words.test.ts`): другая сторона — «покупатель»; нет слов
// «заказчик», «клиент», «отклик», «договор», «выплата», «платформа». В v1 те же шаги — `ru.requests.pre` и
// `ru.requests.executorRequest` (там «заказчик» и «договор»), поэтому тексты здесь свои; совпадающие по смыслу и словам —
// ссылками на v1.
import { requests } from "../requests";
import { preContract } from "../pre-contract";

const v1 = requests.executorRequest;
const project = preContract.project;

export const masterPreContract = {
  /** Пометка в строке под заголовком: по чьим размерам считали цену. */
  sizes: {
    site: "По точным размерам замерщика",
    self: "По размерам покупателя",
  },
  /** Строки «Что нужно покупателю» о замере помещения замерщиком. */
  site: {
    sizes: preContract.site.sizes,
    notes: preContract.site.notes,
    measuredAt: preContract.site.measuredAt,
  },
  /** Своё предложение на доофертном пути (как `OfferSummary` v1): предварительная цена, итоговая после замера, условия замера. */
  summary: {
    price: "Предварительная цена",
    finalPrice: requests.measurements.finalPrice,
    terms: v1.terms,
    termsValue: {
      FREE: requests.terms.FREE,
      INCLUDED: requests.terms.INCLUDED,
      FEE_IF_NO_DEAL: (fee: string) => `Выезд на замер ${fee}, если сделка не состоится (оплата напрямую вам)`,
    },
  },
  /** «Мои предложения»: выбранное предложение на замере. */
  offers: {
    measuring: "Замер назначен",
    measured: "Замер выполнен",
    measurementAt: (when: string) => `Замер ${when}`,
  },
  /** Условия замера в форме предложения. */
  offer: {
    terms: v1.terms,
    termsOption: requests.termsOption,
    fee: requests.measurements.fee,
    feeRequired: requests.validation.feeRequired,
  },

  now: {
    sent: { title: "Предложение отправлено", body: "Покупатель сравнит предложения и выберет мастера. Мы сообщим о выборе.", next: "Если выберут вас — замер" },
    deposit: {
      title: preContract.deposit.title,
      wait: (amount: string) => `Покупатель вносит залог ${amount} напрямую вам. Когда он отметит взнос, подтвердите получение — затем назначьте замер.`,
      marked: (amount: string) => `Покупатель отметил, что внёс залог ${amount}. Подтвердите получение.`,
      next: "Затем — замер",
    },
    schedule: { title: "Покупатель выбрал ваше предложение", body: "Договоритесь о замере в чате и назначьте время выезда.", next: "После замера — итоговая цена" },
    scheduled: { title: (when: string) => `Замер назначен: ${when}`, body: "После замера внесите итоговую цену.", next: "Затем — проект" },
    project: {
      title: "Подготовьте проект",
      body: "Материалы, расшифровка стоимости, срок и гарантия. Покупатель утвердит проект или попросит изменить.",
      next: "После утверждения — оферта",
    },
    projectAfterOffer: {
      title: "Подготовьте проект",
      body: (min: string, max: string) => `Оферта заключена с ценой до проекта. Утверждённый проект фиксирует цену в пределах ±15 %: от ${min} до ${max}.`,
    },
    changes: { title: "Покупатель просит изменить проект", next: "Отправьте новую версию" },
    sentProject: { title: "Проект отправлен", body: "Ждём решения покупателя.", next: "После утверждения — оферта" },
    approved: { title: "Проект утверждён", body: "Ждём согласия покупателя на оферту.", next: "Затем — сделка" },
    approvedAfterOffer: { title: "Проект утверждён", body: "Цена проекта зафиксирована в пределах допуска оферты." },
    offerFirst: {
      title: "Ждём согласия покупателя на оферту",
      body: "Цена оферты — из вашего предложения, с допуском ±15 %. После замера и проекта цена фиксируется.",
      next: "Затем — сделка",
    },
    deal: { title: "Цена принята — создана сделка", body: "Оферта ждёт подписи в сделке.", next: "Шаги и деньги — на экране сделки" },
    withdrawn: { title: "Вы отозвали предложение" },
    declined: { title: "Выбран другой мастер", body: "Покупатель выбрал другого мастера или сделка не состоялась." },
    noDeal: { title: "Замер завершён без сделки", fee: (fee: string) => `Плата за выезд к оплате покупателем напрямую вам: ${fee}.` },
  },

  deposit: {
    confirm: preContract.deposit.confirm,
    dialog: {
      title: preContract.deposit.confirmConfirmTitle,
      body: "Залог учитывается в цене оферты. Если покупатель откажется без причины, залог остаётся вам за выезд.",
      action: preContract.deposit.confirmConfirm,
    },
    done: "Залог подтверждён",
  },

  schedule: { title: "Время замера", date: "Дата замера", time: "Время начала", timePlaceholder: "Выберите время", required: "Укажите дату и время замера", submit: v1.schedule, done: "Замер назначен" },

  complete: {
    title: "Итог замера",
    finalPrice: requests.measurements.finalPrice,
    result: "Итог замера для покупателя (по желанию)",
    submit: v1.complete,
    done: "Итоговая цена отправлена покупателю",
  },

  noDeal: {
    action: v1.noDeal,
    dialog: {
      title: v1.noDealConfirmTitle,
      body: "Заявка снова откроется для других мастеров. Плата за выезд, если она в условиях, — только запись: покупатель платит вам напрямую.",
      action: v1.noDealConfirm,
    },
    done: "Отмечено: сделка не состоялась",
  },

  project: {
    title: "Проект мебели",
    materials: project.materials,
    costLines: project.costLines,
    lineTitle: project.lineTitle,
    lineAmount: (n: number) => `Строка ${n}: сумма`,
    addLine: project.addLine,
    removeLine: project.removeLine,
    duration: project.duration,
    warranty: project.warranty,
    total: project.total,
    totalHint: project.totalHint,
    send: project.send,
    sendNew: project.sendNew,
    sent: "Проект отправлен покупателю",
    version: project.version,
    status: { SUBMITTED: "Ждёт решения покупателя", APPROVED: project.status.APPROVED, CHANGES_REQUESTED: project.status.CHANGES_REQUESTED },
    comment: "Комментарий покупателя",
    totalRow: project.totalRow,
    durationRow: project.durationTile,
    warrantyRow: project.warrantyTile,
  },

  /**
   * Слова текстов модуля (v1), которых нет в словаре мастера v2: отказ модуля с ними мастеру показывается общим текстом
   * (`errors.failed`). Шаблон, а не строка — тесты слов строк его не читают.
   */
  v1Words: /заказчик|договор(?!ит|ён)|исполнител|отклик|площадк/i,

  errors: {
    outOfTolerance: (min: string, max: string) => `Цена вне допуска оферты (от ${min} до ${max}). Напишите оператору.`,
    changed: "Пока вы смотрели, шаг заявки изменился. Проверьте страницу",
    failed: "Не получилось. Проверьте данные и попробуйте ещё раз",
  },
} as const;
