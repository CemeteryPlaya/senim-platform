import { ru } from "@/i18n/ru";
import { isPersonError } from "@/modules/identity";
import { AppError, isAppError } from "@/platform/errors";

// Отказы модуля requests на доофертных шагах покупателя → тексты экрана покупателя. В текстах модуля (v1) — «заказчик»,
// «договор», «исполнитель», «отклик»: покупателю их не показываем. Ошибки у полей (схема модуля) остаются у полей.

const t = ru.app.buyerPreContract.errors;
/** Слова текстов модуля, которых нет в словаре покупателя v2 (тот же шаблон, что у мастера). */
const V1_WORDS = ru.app.masterPreContract.v1Words;

/**
 * Отказ модуля → тот же код с текстом покупателя: шаг уже другой (переход по таблице не прошёл, флаг выключен) — «шаг
 * изменился»; не найдено — «не нашли»; прочее со словами v1 — общий текст. Не-AppError — как есть. Ошибки личности
 * (ФИО и ИИН покупателя: IDENTITY_REQUIRED, отказы identity, в том числе CONFLICT «ИИН занят») — как есть, к полям формы.
 */
export function preFailure(e: unknown): unknown {
  if (isPersonError(e)) return e;
  if (!isAppError(e)) return e;
  if (e.code === "CONFLICT" || e.code === "FORBIDDEN") return new AppError(e.code, t.changed);
  if (e.code === "NOT_FOUND") return new AppError(e.code, t.notFound);
  if (V1_WORDS.test(e.message)) return new AppError(e.code, t.failed, e.details);
  return e;
}
