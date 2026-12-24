// Тексты зоны «companies»: профиль исполнителя, портфолио, каталог, публичная страница, чат.

import { dealPortfolio, inspiration } from "./inspiration";

/** Русское множественное число: plural(5, ["год", "года", "лет"]) → «лет». */
function plural(n: number, forms: readonly [one: string, few: string, many: string]): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

const money = (n: number) => `${n.toLocaleString("ru-RU")} ₸`;

export const companies = {
  inspiration,
  dealPortfolio,
  errors: {
    executorNotFound: "Исполнитель не найден",
    executorOnly: "Раздел доступен только исполнителю",
    unknownFurnitureType: "Выберите тип мебели из списка",
  },
  photoAlt: (title: string, n: number) => `${title} — фото ${n}`,
  noPhoto: "Фото пока нет",

  /** Адрес мастерской или офиса (№6): в анкете регистрации, в профиле и у оператора при модерации. */
  address: {
    title: "Адрес мастерской или офиса",
    lead: "Заказчики видят город и район. Улицу и дом — только если на платформе включён показ наименования исполнителя.",
    city: "Город",
    district: "Район",
    street: "Улица и дом",
    errors: {
      city: "Укажите город",
      cityOnly: "Укажите только название города",
      district: (max: number) => `Район — до ${max} символов`,
      street: (max: number) => `Улица и дом — до ${max} символов`,
    },
  },

  /** «Исполнитель №N» в падежах (именительный — ru.common.executorLabel) и переключатель «имя скрыто / показано» (№6). */
  identity: {
    labelGen: (n: number) => `Исполнителя №${n}`,
    labelDat: (n: number) => `Исполнителю №${n}`,
    address: "Адрес мастерской",
    modes: {
      HIDDEN: "Имя скрыто",
      SHOWN: "Имя показано",
    },
    modeHints: {
      HIDDEN: "«Исполнитель №N» и город",
      SHOWN: "Наименование исполнителя и город",
    },
    save: "Сохранить",
    saved: "Сохранено",
  },

  /** Как исполнитель выглядит для заказчика — общие подписи для каталога, страницы исполнителя и карточек. */
  executor: {
    rating: (avg: number) => avg.toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    ratingLabel: (avg: number, count: number) =>
      count === 0 ? "Отзывов пока нет" : `Рейтинг ${avg.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} из 5`,
    reviews: (n: number) => (n === 0 ? "нет отзывов" : `${n} ${plural(n, ["отзыв", "отзыва", "отзывов"])}`),
    experience: (years: number) => (years === 0 ? "Опыт не указан" : `Опыт ${years} ${plural(years, ["год", "года", "лет"])}`),
    completedDeals: (n: number) => `Завершено сделок на платформе: ${n}`,
    segment: "Сегмент",
    noSegment: "Сегмент не присвоен",
    specializations: "Делает",
    measurement: {
      FREE: "Замер бесплатно",
      INCLUDED: "Замер включён в стоимость заказа",
      FEE_IF_NO_DEAL: (fee: number | null) =>
        fee ? `${money(fee)} за выезд замерщика, если сделка не состоялась` : "Плата за выезд, если сделка не состоялась",
    },
  },

  catalog: {
    title: "Каталог работ",
    filters: {
      label: "Фильтры",
      type: "Что ищем",
      allTypes: "Все типы",
      style: "Стиль",
      segment: "Сегмент",
      price: "Цена",
      any: "Любой",
      apply: "Показать",
      reset: "Сбросить фильтры",
      prices: {
        upto300: "до 300 тыс. ₸",
        "300-700": "300–700 тыс. ₸",
        "700-1500": "700 тыс. – 1,5 млн ₸",
        from1500: "от 1,5 млн ₸",
      },
    },
    found: (n: number) => `${n} ${plural(n, ["работа", "работы", "работ"])}`,
    priceFrom: "от",
    wantSimilar: "Хочу похожее",
    empty: {
      title: "По этим фильтрам работ нет",
      text: "Попробуйте другой стиль или цену — или оставьте заявку, и исполнители сами предложат варианты.",
      action: "Оставить заявку",
    },
    pagination: {
      label: "Страницы каталога",
      prev: "Предыдущая страница",
      next: "Следующая страница",
      page: (n: number, total: number) => `Страница ${n} из ${total}`,
    },
  },

  publicPage: {
    /** По режиму «имя скрыто / показано» (№6): PublicExecutorView.nameShown. */
    description: {
      hidden: "Наименование и контакты исполнителя откроются только в договоре. Общение — во внутреннем чате.",
      shown: "Реквизиты исполнителя — в договоре, телефон не показывается. Общение — во внутреннем чате.",
    },
    facts: "Об исполнителе",
    about: "О себе",
    aboutEmpty: "Исполнитель пока ничего о себе не написал.",
    portfolio: "Работы",
    reviews: "Отзывы заказчиков",
    reviewRating: (n: number) => `Оценка ${n} из 5`,
    back: "К каталогу",
  },

  profile: {
    title: "Профиль",
    status: {
      PENDING: "Профиль на проверке у оператора. Пока можно заполнить профиль и портфолио — заявки начнут приходить после подтверждения.",
      REJECTED: "Оператор отклонил регистрацию.",
      rejectReason: (reason: string) => `Причина: ${reason}`,
    },
    segment: "Сегмент",
    legalName: "Наименование для договора",
    fields: {
      about: "О себе",
      experience: "Опыт, лет",
      specializations: "Что делаете",
      measurement: "Условия замера",
      fee: "Плата за выезд, ₸",
    },
    measurementOptions: {
      FREE: { label: "Бесплатно", description: "Замерщик приезжает без оплаты" },
      INCLUDED: { label: "Включён в стоимость", description: "Стоимость замера входит в цену заказа" },
      FEE_IF_NO_DEAL: { label: "Плата, если сделки нет", description: "Например, 10 000 ₸ за выезд — напрямую вам" },
    },
    save: "Сохранить профиль",
    saved: "Профиль сохранён",
    aboutMasked: "Из текста «О себе» убраны контакты или наименование: заказчики общаются с вами только в чате.",
    errors: {
      aboutTooLong: (max: number) => `Расскажите о себе короче — до ${max} символов`,
      experience: "Укажите опыт целым числом лет, от 0 до 60",
      fee: (min: number, max: number) => `Укажите плату за выезд от ${min.toLocaleString("ru-RU")} до ${max.toLocaleString("ru-RU")} ₸`,
    },
  },

  portfolio: {
    title: "Портфолио",
    add: "Добавить работу",
    newTitle: "Новая работа",
    editTitle: "Изменить работу",
    back: "К портфолио",
    published: "Опубликована",
    hidden: "Скрыта",
    publish: "Опубликовать",
    unpublish: "Скрыть из каталога",
    edit: "Изменить",
    delete: "Удалить",
    deleteConfirm: {
      title: "Удалить работу?",
      text: "Работа исчезнет из каталога и с вашей страницы. Это действие нельзя отменить.",
      confirm: "Да, удалить",
    },
    empty: {
      title: "Работ пока нет",
      text: "Добавьте 3–5 лучших работ с фото — так заказчики быстрее выберут вас.",
    },
    fields: {
      type: "Тип мебели",
      style: "Стиль",
      title: "Название",
      description: "Описание",
      price: "Цена от, ₸",
      published: "Показывать в каталоге",
      place: "Где делали",
    },
    photos: {
      title: "Фото работы",
      hint: (max: number) => `До ${max} фото. Первое фото — обложка в каталоге.`,
    },
    save: "Сохранить",
    create: "Добавить работу",
    saved: "Сохранено",
    masked: "Из названия или описания убраны контакты или наименование.",
    errors: {
      notFound: "Работа не найдена",
      type: "Выберите тип мебели",
      style: "Выберите стиль",
      title: (min: number, max: number) => `Название — от ${min} до ${max} символов`,
      description: (max: number) => `Описание — до ${max} символов`,
      price: "Укажите цену целым числом в тенге",
      hasRequests: "По этой работе уже есть заявки. Её можно снять с публикации, но не удалить",
      tooManyPhotos: (max: number) => `У работы может быть не больше ${max} фото`,
      photoNotFound: "Фото не найдено",
    },
  },

  /** «Лучшие работы» мастера на публичной странице. */
  highlights: {
    errors: {
      approvedOnly: "Лучшие работы выбирают после подтверждения профиля",
      tooMany: (max: number) => `Можно выбрать не больше ${max} работ`,
      duplicate: "Одну работу нельзя выбрать дважды",
      notFound: "Работа или сделка не найдена",
      workNotPublished: "Выбрать можно только опубликованную работу",
      workFromDeal: "Работа из сделки выбирается как сделка",
      workWithoutPhoto: "Добавьте к работе фото — без него её не покажут покупателям",
      dealNotShowable: "Сделку можно выбрать, когда она окончена, оферта заключена и покупатель разрешил показать фото",
    },
  },

  chat: {
    /** Подставляется вместо телефона, e-mail, ссылки или мессенджера. Хранится в БД как часть текста. */
    maskPlaceholder: "[контакт скрыт]",
    title: "Чат с исполнителем",
    clientLabel: "Покупатель",
    operatorReadOnly: "Оператор видит переписку, но не пишет в неё",
    note: "Общение — только здесь. Телефоны, ссылки и e-mail скрываются автоматически.",
    closed: {
      operatorClosed: "Чат закрыт оператором — можно только читать",
      offerWithdrawn: "Исполнитель отозвал отклик — чат закрыт",
      offerDeclined: "Отклик отклонён — чат закрыт",
      requestCancelled: "Заявка отменена — чат закрыт",
      dealCancelled: "Сделка отменена — чат закрыт",
      dealRefunded: "Деньги вернулись покупателю — чат закрыт",
    },
    errors: {
      notFound: "Переписка не найдена",
      empty: "Напишите сообщение",
      tooLong: (max: number) => `Сообщение не длиннее ${max} символов`,
      attachmentsBeforeOffer: "Фото можно отправлять после заключения оферты",
      tooManyAttachments: (max: number) => `Можно прикрепить не больше ${max} файлов`,
      rateLimited: "Слишком много сообщений подряд. Подождите минуту",
    },
    notify: {
      title: (from: string) => `Новое сообщение: ${from}`,
      /** Сообщение только с фото, без текста: вместо текста в уведомлении и в списке чатов. */
      photo: "Фото",
    },
    /** Оператор закрывает и открывает чат (ответ №19). */
    moderation: {
      closedTitle: "Чат закрыт оператором",
      closedReason: (reason: string) => `Причина: ${reason}`,
      close: "Закрыть чат",
      reasonLabel: "Причина закрытия",
      reopen: "Открыть чат снова",
      reasonRequired: (min: number, max: number) => `Напишите причину — от ${min} до ${max} символов`,
      notify: {
        closed: { title: "Чат закрыт оператором", body: (reason: string) => `Причина: ${reason}` },
        reopened: { title: "Чат снова открыт", body: "Оператор открыл переписку — можно писать." },
      },
      errors: {
        close: "Чат уже закрыт",
        reopen: "Чат уже открыт",
      },
    },
    /** Телефон заказчика исполнителю — по согласию заказчика после переписки (ответ №21, ADR-008). */
    phone: {
      share: "Показать мой телефон исполнителю",
      confirmTitle: "Показать телефон?",
      confirmText: "Исполнитель сможет вам позвонить. Скрыть номер можно в любой момент.",
      confirmYes: "Показать",
      shared: "Исполнитель видит ваш телефон",
      revoke: "Скрыть телефон",
      executorLabel: "Телефон заказчика",
      notify: { title: "Покупатель открыл вам свой телефон", body: "Номер — в чате с ним." },
      errors: {
        share: "Телефон уже показан",
        revoke: "Телефон уже скрыт",
        notTalked: "Сначала обменяйтесь сообщениями в чате",
        disabled: "Показ телефона до оферты выключен",
        afterOffer: "Оферта заключена — контакты уже видны обеим сторонам",
      },
    },
    /** Контакты другой стороны после заключения оферты (ТЗ п. 3). */
    contacts: {
      hint: "Оферта заключена — теперь вы видите контакты друг друга",
      phone: "Телефон",
      instagram: "Instagram",
      call: (display: string) => `Позвонить ${display}`,
      errors: { dealNotFound: "Сделка не найдена" },
    },
  },
} as const;
