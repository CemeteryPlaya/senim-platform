// Тексты замерщика (роль MEASURER) нового интерфейса: замеры помещения до предложений мастеров — сценарий «Замерщик»
// до оферты, флаг preContractFlows (по умолчанию выключен). Зона общая (master-words.test.ts): нет слов «платформа»,
// «отклик», «комиссия», «эскроу», «демо», «тестовый»; другая сторона заявки — «мастера».
import { requests } from "../requests";
import { executor } from "../executor";
import { preContract } from "../pre-contract";

const v1 = preContract.measurer;

export const measurer = {
  /** Список замеров — дом замерщика при включённом флаге. */
  list: {
    metaTitle: v1.metaTitle,
    title: v1.title,
    chipsLabel: executor.measurer.chipsLabel,
    chips: executor.measurer.chips,
    chip: (label: string, n: number) => `${label} · ${n}`,
    assignedAt: executor.measurer.assignedAt,
    doneAt: executor.measurer.doneAt,
    empty: { title: v1.emptyTitle, body: v1.emptyText },
    emptyFilter: executor.measurer.emptyFilter,
  },

  /** Экран одного замера: что в заявке, адрес выезда (если есть) и форма результата. */
  visit: {
    metaTitle: "Замер",
    back: v1.title,
    request: requests.request.detailsTitle,
    formTitle: v1.formTitle,
    width: v1.width,
    height: v1.height,
    depth: "Глубина, см (по желанию)",
    notes: "Заметки для мастеров (по желанию)",
    photos: v1.photos,
    photosAdd: "Добавить фото",
    photoName: (n: number) => `Фото ${n}`,
    uploading: "Дождитесь окончания загрузки фото",
    rejectType: "Подходят только фото",
    rejectLimit: (max: number) => `Можно добавить не больше ${max} фото`,
    submit: "Отправить замер",
    confirm: {
      title: v1.submitConfirmTitle,
      body: "Заявку с вашими размерами увидят мастера. Изменить замер после отправки нельзя.",
      action: v1.submitConfirm,
    },
    sent: "Замер отправлен: заявка открыта мастерам",
    done: { title: v1.doneTitle, body: "Заявка открыта мастерам." },
    sizes: preContract.site.sizes,
    notesDone: "Заметки",
  },
} as const;
