// Тексты зоны «deal»: сделка по ТЗ п. 9 (ADR-009) — оферта, оплата, работа, сдача, акт приёмки, выплата,
// отмена, спор, «Ход работ», отзыв. Деньги — в payments.ts. Без слов «комиссия» и «эскроу».

export const deal = {
  listTitle: "Сделки",
  number: (n: number) => `Сделка №${n}`,
  createdAt: "Создана",

  status: {
    CREATED: "Оферта: подпись и оплата",
    PAID_HOLD: "Оплачено, ждёт начала работ",
    IN_PROGRESS: "Идут работы",
    READY: "Работа сдана, ждёт приёмки",
    ACCEPTED: "Принято, идёт выплата",
    SPLIT_PAYOUT: "Завершена",
    CANCELLED: "Отменена",
    REFUNDED: "Деньги возвращены",
  },

  /** Одно главное действие на экране сделки (nextStep): что сейчас происходит или что сделать. */
  next: {
    signContract: "Проверьте условия оферты и подпишите её",
    waitContractSignature: "Ждём подпись оферты другой стороной",
    pay: "Оферта заключена. Оплатите заказ — деньги будут под защитой банка",
    waitPayment: "Ждём оплату покупателя",
    waitPaymentConfirmation: "Банк подтверждает оплату",
    startWork: "Деньги покупателя в банке — можно начинать работу",
    waitStart: "Мастер скоро начнёт работу",
    submitReady: "Когда закончите, сдайте работу с фото результата",
    waitReady: "Мастер выполняет работу",
    signAct: "Мастер сдал работу. Проверьте её и подпишите акт приёмки",
    signActEcp: "Работа сдана. Подпишите акт приёмки ЭЦП — без вашей подписи выплата не начнётся",
    waitAct: "Покупатель проверяет работу",
    waitMasterActSignature: "Акт подписан вами. Ждём подпись мастера",
    waitPayout: "Банк проводит выплату",
    waitRefund: "Банк возвращает деньги покупателю",
    waitDispute: "Оператор рассматривает спор",
    resolveDispute: "Открыт спор — нужно решение оператора",
    leaveReview: "Сделка завершена. Оцените мастера",
    done: "Сделка завершена",
    cancelled: "Сделка отменена",
    refunded: "Деньги возвращены покупателю",
    none: "Действий не требуется",
  },

  /** Подписи кнопок действий сделки. */
  actions: {
    signContract: "Подписать оферту",
    pay: (amount: string) => `Оплатить ${amount}`,
    startWork: "Начать работу",
    submitReady: "Сдать работу",
    signAct: "Подписать акт",
    signActEcp: "Подписать акт ЭЦП",
    resolveDispute: "Решить спор",
    cancel: "Отменить сделку",
    openDispute: "Открыть спор",
    addProgress: "Добавить отчёт",
  },

  sections: {
    next: "Что дальше",
    money: "Деньги",
    details: "Подробнее о заказе",
    progress: "Ход работ",
    ready: "Сдача работы",
    dispute: "Спор",
    review: "Отзыв",
    events: "История событий",
  },

  pay: {
    redirecting: "Открываем страницу оплаты…",
  },

  cancel: {
    title: "Отменить сделку?",
  },

  /** Сдача работы (READY): фото обязательно, геолокация — мягкая проверка. */
  ready: {
    photosLabel: "Фото результата",
    photosHint: "Хотя бы одно фото: покупатель увидит его в акте приёмки.",
    locating: "Определяем местоположение…",
    photoAlt: (n: number) => `Фото результата ${n}`,
    submittedAt: "Сдано",
  },

  /** «Ход работ»: необязательные фото-отчёты мастера, без денег и актов. */
  progress: {
    titleLabel: "Заголовок",
    textLabel: "Что сделано",
    photosLabel: "Фото",
    photoAlt: (title: string, n: number) => `${title}: фото ${n}`,
    untitled: "Отчёт",
  },

  review: {
    ratingLabel: "Оценка",
    textLabel: "Отзыв",
  },

  history: {
    empty: "Событий пока нет.",
    actor: { CLIENT: "Покупатель", EXECUTOR: "Мастер", OPERATOR: "Оператор", SYSTEM: "Система" },
    action: {
      "deal.created": "Сформирована оферта",
      "deal.signed": "Оферта подписана обеими сторонами",
      "deal.payment.requested": "Покупатель начал оплату",
      "deal.paid": "Деньги зарезервированы в банке",
      "deal.started": "Мастер начал работу",
      "deal.ready": "Мастер сдал работу",
      "deal.accepted": "Покупатель подписал акт приёмки",
      "deal.completed": "Мастер получил выплату",
      "deal.cancelled": "Сделка отменена",
      "deal.cancel.requested": "Покупатель отменил сделку, деньги возвращаются",
      "deal.refunded": "Деньги возвращены покупателю",
      "deal.progress.reported": "Мастер добавил отчёт о ходе работ",
      "dispute.opened": "Открыт спор",
      "dispute.position.submitted": "Сторона отправила позицию по спору",
      "dispute.resolved": "Оператор решил спор",
      "review.created": "Оставлен отзыв",
      "portfolio.consent_given": "Покупатель разрешил показать фото в портфолио мастера",
      "portfolio.consent_revoked": "Покупатель отозвал разрешение показывать фото",
      "deal.showcase.changed": "Покупатель изменил, что видно в профиле мастера",
      "request.address.set": "Покупатель указал адрес сделки",
      "payment.operation.succeeded": "Банк провёл операцию",
      "payment.operation.failed": "Операция банка не прошла",
      "payment.operation.confirmed": "Оператор подтвердил операцию банковским документом",
      "document.created": "Сформирован документ",
      "document.signature.added": "Сторона подписала документ",
      "document.signed": "Документ подписан",
      "document.superseded": "Документ больше не действует",
      "document.signing.started": "Сторона начала подпись документа",
      "document.hand_signature.added": "Сторона добавила подпись от руки",
      "document.sigex.attempt": "Документ отправлен на подготовку к подписи ЭЦП",
      "document.sigex.refused": "Сервис подписи отказал в подготовке документа",
      "document.sigex.registered": "Документ подготовлен к подписи ЭЦП",
      "document.sigex.expired": "Срок подготовки документа к ЭЦП истёк, документ готовится заново",
      "document.sigex.mismatch": "Файл в сервисе подписи не совпал с документом",
      "document.sigex.reset": "Сервис подписи не принял файл повторно, документ готовится заново",
      "document.sigex.rejected": "Подпись ЭЦП не принята",
      "document.link.created": "Выдана ссылка на документ",
      "document.link.opened": "Документ открыт по ссылке",
      "deal.public.consent_granted": "Сторона разрешила показать сделку на витрине",
      "deal.public.consent_revoked": "Сторона отозвала разрешение показывать сделку",
      "payment.operation.retried": "Оператор повторил операцию банка",
      "chat.closed": "Оператор закрыл чат",
      "chat.reopened": "Оператор снова открыл чат",
    } as Record<string, string>,
  },

  /**
   * Уведомления о сделке: `order` — «Кухня, сделка №26» (заказ называют и текстом, и номером). Заголовок уходит в push и SMS:
   * без сумм, имён и названия заказа.
   */
  notify: {
    order: (title: string, n: number) => `${title}, сделка №${n}`,
    /** Кто это сделал — словом экранов, а не «другая сторона». */
    side: { CLIENT: "покупатель", EXECUTOR: "мастер" },
    offerReady: {
      title: "Оферта готова к подписи",
      body: (order: string) => `${order}: проверьте условия и подпишите оферту.`,
    },
    /** Вместо `offerReady` — тому, чью цену приняла другая сторона. */
    priceAgreed: {
      CLIENT: (order: string, amount: string) => ({ title: "Оферта готова к подписи", body: `${order}: мастер согласился на ${amount}. Проверьте условия и подпишите оферту.` }),
      EXECUTOR: (order: string, amount: string) => ({ title: "Оферта готова к подписи", body: `${order}: покупатель согласился на ${amount}. Проверьте условия и подпишите оферту.` }),
    },
    signed: {
      CLIENT: { title: "Оферта заключена", body: (order: string, amount: string) => `${order}: оплатите ${amount} — деньги будут под защитой банка.` },
      EXECUTOR: { title: "Оферта заключена", body: (order: string) => `${order}: ждём оплату покупателя.` },
    },
    started: { title: "Мастер начал работу", body: (order: string) => `${order}: работы начались.` },
    ready: { title: "Работа сдана", body: (order: string) => `${order}: проверьте работу и подпишите акт приёмки.` },
    accepted: {
      CLIENT: { title: "Акт приёмки подписан", body: (order: string) => `${order}: банк переводит оплату мастеру.` },
      EXECUTOR: { title: "Акт приёмки подписан", body: (order: string) => `${order}: банк переводит оплату вам.` },
    },
    completed: { title: "Сделка завершена", body: (order: string) => `${order}: деньги переведены, сделка закрыта.` },
    cancelled: { title: "Сделка отменена", body: (order: string, by: string) => `${order}: сделку отменил ${by}.` },
    refundRequested: { title: "Покупатель отменил сделку", body: (order: string) => `${order}: деньги возвращаются покупателю.` },
    progress: { title: "Новый отчёт о ходе работ", body: (order: string) => `${order}: мастер добавил отчёт.` },
    disputeOpened: { title: "Открыт спор", body: (order: string, by: string) => `${order}: ${by} открыл спор. Отправьте свою позицию.` },
    disputeResolved: { title: "Спор решён", body: (order: string) => `${order}: оператор принял решение — оно в сделке.` },
    review: { title: "Новый отзыв", body: (order: string, rating: number) => `${order}: покупатель поставил оценку ${rating} из 5.` },
    /** Операторам. */
    operators: {
      disputeOpened: { title: "Новый спор", body: (order: string) => `${order}: открыт спор.` },
      /** Ручной провайдер: реквизиты покупателю сообщает поддержка. */
      paymentRequested: { title: "Покупатель ждёт, как перевести деньги", body: (order: string, amount: string) => `${order}: ${amount}` },
    },
  },

  /** Сообщения разбора входа (schemas.ts). */
  validation: {
    tooLong: (max: number) => `Не больше ${max} символов`,
    badRef: "Ссылка на сделку устарела. Обновите страницу",
    price: "Цена — больше нуля и не больше 1 млрд ₸",
    title: "Укажите название заказа",
    deliveryPhotos: "Добавьте хотя бы одно фото результата",
    tooManyPhotos: (max: number) => `Не больше ${max} фото`,
    coordsPair: "Координаты неполные — обновите геолокацию",
    progressText: "Опишите, что сделано",
    progressEmpty: "Добавьте фото или напишите, что сделано",
    disputeDescription: "Опишите ситуацию подробнее — хотя бы 10 символов",
    disputePosition: "Опишите позицию подробнее — хотя бы 10 символов",
    rationale: "Обоснуйте решение — хотя бы 10 символов",
    shareOnlyPartial: "Сумма мастеру указывается только при частичном разделе",
    rating: "Оценка от 1 до 5",
    showcaseAddress: "Выберите, показывать ли город",
  },

  errors: {
    notFound: "Сделка не найдена",
    disputeNotFound: "Спор не найден",
    notAllowedNow: "Сейчас это действие недоступно. Обновите страницу",
    notYourAction: "Это действие делает другая сторона",
    disputeOpen: "Открыт спор: до решения оператора действия по сделке недоступны",
    notSigned: "Сначала оферту должны подписать обе стороны",
    holdNotSettled: "Оплата ещё не подтверждена банком",
    holdPending: "Оплата уже в обработке — дождитесь ответа банка",
    moneyLeaving: "Деньги уже возвращаются или выплачиваются — действие недоступно",
    actNotSigned: "Акт приёмки ещё не подписан",
    payoutNotSettled: "Выплата ещё не подтверждена банком",
    refundNotSettled: "Возврат ещё не подтверждён банком",
    cancelOnlyClient: "После оплаты отменить сделку может только покупатель. Если есть проблема — откройте спор",
    cancelOnlyDispute: "Работы уже начались: отменить сделку можно только через спор",
    disputeNotNow: "Спор можно открыть после оплаты и пока акт не подписали обе стороны",
    disputeExists: "По этой сделке уже открыт спор",
    disputeResolved: "Спор уже решён",
    shareRange: "Сумма мастеру — больше нуля и не больше цены по оферте",
    progressNotNow: "Отчёт о ходе работ можно добавить, пока идут работы",
    wrongDocument: "Документ не относится к этой сделке",
    dealExists: "Сделка по этой заявке уже создана",
    badDealInput: "Заявка и отклик не совпадают",
    selfDeal: "Нельзя заключить сделку с самим собой",
    positionNotParty: "Позицию отправляет сторона сделки",
    reviewsOff: "Отзывы пока выключены",
    reviewExists: "Отзыв по этой сделке уже оставлен",
    reviewOnlyCompleted: "Отзыв можно оставить после завершения сделки",
    onlyClientReviews: "Отзыв оставляет покупатель",
    selfReview: "Нельзя оставить отзыв самому себе",
    showcaseOnlyEnded: "Выбрать, что показать в профиле мастера, можно после окончания сделки",
  },
} as const;
