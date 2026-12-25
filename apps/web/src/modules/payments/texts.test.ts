import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";

const ORDER = ru.deal.notify.order("Кухня", 26);
const AMOUNT = "1 000 ₸";

/** Все строки зоны; функции вызываются с образцами: первым — заказ, дальше суммы. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") return strings((value as (...a: unknown[]) => unknown)(ORDER, AMOUNT, AMOUNT));
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

type Notice = { path: string; title: string; body: string; keys: string[] };

/** Уведомления словаря: тексты операторов (`operators`) — отдельная зона. */
function notices(value: unknown, path: string): Notice[] {
  const v = typeof value === "function" ? (value as (...a: unknown[]) => unknown)(ORDER, AMOUNT, AMOUNT) : value;
  if (!v || typeof v !== "object") return [];
  if ("title" in v && "body" in v) {
    // Заголовок-функция — у подписи документа: ей передают вид документа, а не заказ.
    const [title = ""] = strings(typeof v.title === "function" ? v.title("Оферта") : v.title);
    const [body = ""] = strings(v.body);
    return [{ path, title, body, keys: Object.keys(v).sort() }];
  }
  return Object.entries(v).flatMap(([key, item]) => (key === "operators" ? [] : notices(item, `${path}.${key}`)));
}

describe("тексты сделки и денег", () => {
  // Тексты видят покупатель и мастер: «комиссия» и «эскроу» запрещены (ТЗ п. 5, решение 2.1.4).
  it.each(["deal", "payments"] as const)("ru.%s без «эскроу» и «комисси»", (zone) => {
    const bad = strings(ru[zone]).filter((s) => /эскроу|комисси/i.test(s));
    expect(bad).toEqual([]);
  });

  it("доход платформы в истории денег — гарантия 6%, защиты сделки больше нет (ADR-015)", () => {
    expect(ru.payments.history.type.SPLIT_PLATFORM).toBe("Гарантия оплаты и клиента (6%)");
  });
});

describe("журнал сделки", () => {
  it("документ снят с подписи — без слов о новой версии: при отмене сделки её нет", () => {
    expect(ru.deal.history.action["document.superseded"]).toBe("Документ больше не действует");
  });
});

describe("уведомления сторонам: сделка, деньги, документы", () => {
  const all = [...notices(ru.deal.notify, "deal"), ...notices(ru.payments.notify, "payments"), ...notices(ru.documents.notify, "documents")];

  it("сторож видит уведомления всех трёх зон", () => {
    for (const zone of ["deal", "payments", "documents"]) expect(all.some((n) => n.path.startsWith(`${zone}.`))).toBe(true);
    expect(all.length).toBeGreaterThan(25);
  });

  // Текст, вложенный рядом с `title` и `body`, остальные проверки не увидели бы.
  it("у каждого уведомления свой набор: только заголовок и текст", () => {
    expect(all.filter((n) => n.keys.join() !== "body,title")).toEqual([]);
  });

  it("говорят словами экранов: без «выплат», «заморо», «заказчик», «отклик»", () => {
    expect(all.filter((n) => /выплат|заморо|заказчик|отклик/i.test(`${n.title} ${n.body}`))).toEqual([]);
  });

  it("заголовок уходит в push и SMS: без сумм, номера и названия заказа", () => {
    expect(all.filter((n) => /\d|₸/.test(n.title) || n.title.includes("Кухня"))).toEqual([]);
  });

  it("текст начинается с заказа: название и номер сделки", () => {
    expect(all.filter((n) => !n.body.startsWith("Кухня, сделка №26"))).toEqual([]);
  });

  it("покупателю не пишут, сколько получил мастер", () => {
    expect(ru.payments.notify.SPLIT_MASTER.CLIENT(ORDER)).toEqual({ title: "Мастер получил оплату", body: "Кухня, сделка №26: банк перевёл оплату мастеру." });
  });
});
