// Общие тексты: название продукта, единицы, ошибки и подписи, которые берут экраны, модули и PDF.
import { brand } from "@/config/brand";
export const common = {
  brand: brand.name,
  tagline: brand.tagline,
  currency: "₸",
  /** Формы слова для 1, 2–4 и 5+ (склонение — src/features/format/format.ts). */
  units: {
    days: ["день", "дня", "дней"],
    months: ["месяц", "месяца", "месяцев"],
    years: ["год", "года", "лет"],
    deals: ["сделка", "сделки", "сделок"],
  },
  actions: {
    back: "Назад",
    next: "Далее",
    save: "Сохранить",
    cancel: "Отмена",
    close: "Закрыть",
    send: "Отправить",
    confirm: "Подтвердить",
    skip: "Пропустить",
    retry: "Попробовать ещё раз",
    why: "Почему?",
    notNow: "Не сейчас",
    home: "На главную",
  },
  unknown: "Не знаю — подскажет исполнитель",
  loading: "Загрузка…",
  errors: {
    generic: "Что-то пошло не так. Попробуйте ещё раз",
    notFound: "Страница не найдена",
    forbidden: "Нет доступа к этой странице",
    invalid: "Проверьте заполнение полей",
    // Тексты ошибок приложения по умолчанию (platform/errors): когда сервис не передал свой.
    unauthenticated: "Войдите, чтобы продолжить",
    notAllowed: "Недостаточно прав для этого действия",
    notFoundShort: "Не найдено",
    conflict: "Данные уже изменились. Обновите страницу",
    rateLimited: "Слишком много попыток. Попробуйте позже",
    unavailable: "Сервис временно недоступен. Попробуйте позже",
  },
  roles: {
    CLIENT: "Заказчик",
    EXECUTOR: "Исполнитель",
    OPERATOR: "Оператор",
    MEASURER: "Замерщик площадки",
    ADMIN: "Администратор",
  },
  executorLabel: (n: number) => `Исполнитель №${n}`,

  shell: {
    skipLink: "Перейти к содержанию",
    home: `${brand.name} — на главную`,
    more: "Ещё",
    navLabel: "Основное меню",
    menu: "Меню",
    about: `Как работает ${brand.name}`,
  },
  nav: {
    home: "Главная",
    catalog: "Работы",
    inspiration: "Вдохновение",
    /** В макете — «Мои обращения»; оставлено слово глоссария и заголовка страницы (docs/design/README.md). */
    myRequests: "Мои заявки",
    deals: "Сделки",
    orders: "Заказы",
    finance: "Финансы",
    notifications: "Уведомления",
    incoming: "Заявки",
    measurements: "Замеры",
    account: "Профиль",
    company: "Профиль компании",
    portfolio: "Портфолио",
    operator: "Оператор",
    measurer: "Замеры",
    login: "Войти",
    newRequest: "Заявка",
    chat: "Чат",
  },

  ui: {
    /** Доступное имя кнопки с объектом: «Открыть: Заявка №19: Кухня» (видимый текст — начало имени). */
    actionFor: (action: string, target: string) => `${action}: ${target}`,
    optional: "необязательно",
    selectPlaceholder: "Выберите вариант",
    timeline: { done: "пройдено", current: "сейчас", todo: "впереди" },
    workCard: {
      priceFrom: "от",
      verified: "Проверен",
      noPhoto: "Фото пока нет",
    },
    requestCard: {
      isNew: "Новая",
      offers: (n: number) => (n === 0 ? "Откликов пока нет" : `Откликов: ${n}`),
      noPhoto: "Без фото",
    },
    dealProgress: {
      label: "Ход сделки",
      steps: ["Оплата", "Работа", "Готово", "Приёмка", "Выплата"],
      done: "пройдено",
      current: "сейчас",
      caption: (n: number, total: number, name: string) => `Шаг ${n} из ${total}: ${name}`,
      dispute: "Спор открыт — выплата остановлена",
      cancelled: "Сделка отменена",
      refunded: "Деньги возвращены покупателю",
    },
    signed: {
      title: "Договор подписан ЭЦП обеими сторонами",
      meta: (date: string, number: string) => `${date} · документ № ${number}`,
    },
    photo: {
      choose: "Загрузить фото",
      camera: "Сфотографировать",
      count: (n: number, max: number) => `Добавлено ${n} из ${max}`,
      limit: "Больше фото добавить нельзя",
      preview: (n: number) => `Фото ${n}`,
      remove: (n: number) => `Удалить фото ${n}`,
      uploading: (percent: number) => `Загрузка: ${percent}%`,
      failed: "Не загрузилось",
      /** Доступное имя кнопки повтора у фото с ошибкой: начинается с видимого текста (actions.retry) + какое фото. */
      retry: (n: number) => `Попробовать ещё раз: фото ${n}`,
    },
    chat: {
      label: "Сообщения",
      empty: "Сообщений пока нет. Напишите первым — ответ придёт сюда же.",
      input: "Ваше сообщение",
      hint: "Ctrl + Enter — отправить",
      failed: "Сообщение не отправлено. Попробуйте ещё раз",
      you: "Вы",
      masked: "Контакты скрыты: общение идёт только в этом чате",
    },
  },

  /** Страница «Профиль» (/profile): аккаунт и разделы, которых нет во вкладках. */
  account: {
    title: "Профиль",
    metaTitle: "Профиль",
    noName: "Имя не указано",
    who: "Ваши данные",
    /** Подписи строк «метка — значение» о том, кто вошёл. */
    rows: { name: "Имя", role: "Роль", phone: "Телефон" },
    sections: "Разделы",
    app: "Приложение и вход",
  },

  /** Главные экраны ролей («/» после входа). */
  home: {
    hello: (name: string | null) => (name ? `Здравствуйте, ${name}!` : "Здравствуйте!"),
    client: {
      newRequest: "Оставить заявку",
      allDeals: "Все сделки",
      draft: "Черновик — можно продолжить",
      allTypes: "Все типы",
      dealCard: (title: string) => `Моя сделка: ${title}`,
      inBank: "в банке под защитой",
      toPay: "к оплате",
      priceChips: "Цена работы",
      allPrices: "Все",
    },
    executor: {
      sections: "Разделы",
    },
  },
} as const;
