import { describe, expect, it } from "vitest";
import { ru } from "./ru";

/**
 * Уведомления говорят словами экранов — во всех зонах словаря сразу. Зоной считается любой ключ `notify…` и шаблоны
 * фоновых задач: новое уведомление попадает под проверку само, без правки этого файла. Отдельно названа зона
 * `operator.notifications`: её тексты пишет оператор-модуль, а получает мастер.
 *
 * Тексты операторам и администраторам не проверяются (`STAFF`): там «выплата» — рабочее слово очереди.
 */
const ZONE = /^notify/;
const STAFF = /(^|\.)(operators|notifyOperator|operatorBody|registrationPending)(\.|$)/;

const FORBIDDEN: readonly [string, RegExp][] = [
  ["заказчик", /заказчик/i],
  ["отклик", /отклик/i],
  ["выплат", /выплат/i],
  ["заморозка", /замор[оа]|размор[оа]/i],
  ["платформ", /платформ/i],
  ["комисси", /комисси/i],
  ["эскроу", /эскроу/i],
  ["сегмент", /сегмент/i],
  ["исполнитель", /исполнител/i],
  ["договор", /(^|[^а-яё])договор(?!ит|ён)/i],
];

type Text = { path: string; text: string };

/** Все тексты дерева с путём. Функция проверяется по исходнику: в нём видны все ветки, какой образец ни передай. */
function textsOf(value: unknown, path: string): Text[] {
  if (STAFF.test(path)) return [];
  if (typeof value === "string") return [{ path, text: value }];
  if (typeof value === "function") return [{ path, text: String(value) }];
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, item]) => textsOf(item, `${path}.${key}`));
  return [];
}

/** Зоны уведомлений: спускаемся по словарю, пока не встретим ключ `notify…`. */
function zonesOf(value: unknown, path: string): { path: string; value: unknown }[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) => {
    const at = path ? `${path}.${key}` : key;
    return ZONE.test(key) ? [{ path: at, value: item }] : zonesOf(item, at);
  });
}

const zones = [
  ...zonesOf(ru, ""),
  { path: "notifications.templates", value: ru.notifications.templates },
  { path: "operator.notifications", value: ru.operator.notifications },
];
const all = zones.flatMap((zone) => textsOf(zone.value, zone.path));

describe("слова уведомлений во всех зонах словаря", () => {
  it("зоны найдены: сделка, деньги, документы, заявки, чаты, профиль", () => {
    expect(zones.map((zone) => zone.path)).toEqual(
      expect.arrayContaining(["deal.notify", "payments.notify", "documents.notify", "requests.notify", "companies.chat.notify", "companies.chat.moderation.notify", "identity.kyc.notifyExecutor"]),
    );
    expect(all.length).toBeGreaterThan(100);
  });

  it("тексты сотрудникам пропущены, текст рядом с ними — нет", () => {
    const sample = { operators: { title: "Выплата не прошла" }, body: "Ваша выплата", make: (n: number) => (n > 1 ? "Заказчик ждёт" : "ок") };
    expect(textsOf(sample, "x.notify").map((t) => t.path)).toEqual(["x.notify.body", "x.notify.make"]);
  });

  it.each(FORBIDDEN)("нет слова «%s»", (_word, pattern) => {
    expect(all.filter((t) => pattern.test(t.text))).toEqual([]);
  });
});
