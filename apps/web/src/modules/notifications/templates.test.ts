import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NOTIFICATIONS } from "@/seed/data";
import { ru } from "@/i18n/ru";
import { days } from "@/i18n/ru/notifications";
import { renderTemplate, SMS_KINDS, TEMPLATES } from "./templates";

/** Исходники модулей (без тестов и самого notifications): где вид уведомления пишется строкой. */
async function moduleSources(): Promise<string> {
  const root = path.join(process.cwd(), "src/modules");
  const files = (await readdir(root, { recursive: true })).filter(
    (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith(`notifications${path.sep}`),
  );
  return (await Promise.all(files.map((f) => readFile(path.join(root, f), "utf8")))).join("\n");
}

/** Вид шлют строкой. Те же строки бывают действиями журнала («action: "offer.accepted"») — они уведомление не шлют. */
const sentBy = (source: string, kind: string) => new RegExp(`(?<!action: )"${kind.replace(/\./g, "\\.")}"`).test(source);

/** formatMoney ставит неразрывные пробелы — сравниваем текст как его видит человек. */
const plain = (s: string) => s.replace(/ /g, " ");

/** Все строки словаря; тексты-функции — с образцами аргументов. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") return strings((value as (...a: unknown[]) => unknown)("Кухня", "Исп. №3", "Астана"));
  return value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
}

describe("слова уведомлений сторонам — те же, что на экранах", () => {
  const { kyc, payout, registration } = ru.identity;
  it.each([
    ["requests.notify", ru.requests.notify],
    ["notifications.templates", ru.notifications.templates],
    ["identity", [kyc.notifyExecutor, registration.notifyExecutor, payout.notify.title, payout.notify.body]],
    ["уведомления сида", NOTIFICATIONS.map((n) => [n.title, n.body])],
  ])("%s: нет «выплат», «заморо», «заказчик», «отклик»", (_zone, texts) => {
    const all = strings(texts);
    expect(all.length).toBeGreaterThan(4);
    expect(all.filter((s) => /выплат|заморо|заказчик|отклик/i.test(s))).toEqual([]);
  });

  it("новая заявка и прямая заявка различимы: что за мебель, номер, город", () => {
    const { newRequest, directRequest } = ru.requests.notify;
    expect([newRequest.title, directRequest.title]).toEqual(["Новая заявка", "Прямая заявка вам"]);
    for (const n of [newRequest, directRequest]) expect(n.body("Кухня", 41, "Астана")).toBe("Кухня · №41 · Астана");
  });

  it("оператору: форма работы не повторяется, если наименование с неё начинается (op-20)", () => {
    const { body } = registration.notifyOperator;
    expect(body("ТОО", "ТОО «Ағаш»")).toMatch(/^ТОО «Ағаш»\. /);
    expect(body("ИП", "Дала Мебель")).toMatch(/^ИП «Дала Мебель»\. /);
    expect(body("Самозанятый", "Нурланов Арман")).toMatch(/^Самозанятый «Нурланов Арман»\. /);
  });
});

describe("шаблоны уведомлений", () => {
  it("каждый вид уведомления из демо-данных — шаблон или вид, который шлёт модуль", async () => {
    const source = await moduleSources();
    const missing = [...new Set(NOTIFICATIONS.map((n) => n.kind))].filter((k) => !(k in TEMPLATES) && !sentBy(source, k));
    expect(missing).toEqual([]);
  });

  it("отклик: сумма и срок отформатированы, ссылка — на заявку заказчика", () => {
    const n = renderTemplate("offer.received", { requestId: "r1", requestTitle: "Кухня", price: 980000, durationDays: 35 });
    expect(n.title).toBe("Новое предложение");
    expect(plain(n.body)).toBe("«Кухня»: 980 000 ₸, срок 35 дней.");
    expect(n.link).toBe("/requests/r1");
  });

  it("ссылки ведут на экран получателя", () => {
    expect(renderTemplate("offer.accepted", { requestId: "r1", requestTitle: "Шкаф" }).link).toBe("/executor/requests/r1");
    expect(renderTemplate("dispute.resolved", { dealId: "d1", dealTitle: "Шкаф" }).link).toBe("/deals/d1");
    expect(renderTemplate("dispute.opened", { audience: "operator", disputeId: "s1", dealTitle: "Шкаф" }).link).toBe("/operator/disputes/s1");
    expect(renderTemplate("dispute.opened", { audience: "party", dealId: "d1", dealTitle: "Шкаф" }).link).toBe("/deals/d1");
    expect(renderTemplate("registration.pending", { profileId: "p1", summary: "ИП, кухни" }).link).toBe("/operator/executors/p1");
    expect(renderTemplate("measurement.scheduled", { audience: "executor", requestId: "r1", requestTitle: "ТВ", at: new Date("2026-11-02T06:00:00Z") }).link).toBe(
      "/executor/requests/r1",
    );
    expect(renderTemplate("registration.received", {}).link).toBeUndefined();
  });

  it("дата замера — по времени Астаны", () => {
    const n = renderTemplate("measurement.scheduled", { audience: "client", requestId: "r1", requestTitle: "ТВ-зона", at: new Date("2026-11-02T06:00:00Z") });
    expect(n.body).toBe("Замер по заявке «ТВ-зона»: 2 ноября 2026, 11:00.");
  });

  it("замер без сделки: плата за выезд упоминается, только если она есть", () => {
    expect(plain(renderTemplate("measurement.no_deal", { requestId: "r", requestTitle: "Ванная", fee: 10000 }).body)).toContain("Плата за выезд — 10 000 ₸");
    expect(renderTemplate("measurement.no_deal", { requestId: "r", requestTitle: "Ванная", fee: null }).body).not.toContain("Плата");
  });

  it("сегмент — по-русски", () => {
    expect(renderTemplate("registration.approved", { segment: "ECONOMY" }).body).toContain("«Эконом»");
  });

  it("SMS только по важным событиям: ответ стороны по сделке, спор, замер, выбор отклика, регистрация", () => {
    expect([...SMS_KINDS].sort()).toEqual([
      "deal.offer.ready",
      "deal.ready",
      "dispute.opened",
      "dispute.resolved",
      "measurement.reminder",
      "offer.accepted",
      "registration.approved",
      "registration.rejected",
      "request.direct",
      "request.invited",
    ]);
  });

  it.each(["notifications", "files", "pwa"])("тексты зоны %s: без «эскроу», «комиссии» и обещания безопасной оплаты", async (zone) => {
    const source = await readFile(path.join(process.cwd(), `src/i18n/ru/${zone}.ts`), "utf8");
    expect(source.toLowerCase()).not.toMatch(/эскроу|комисси|безопасн/);
  });

  it("склонение дней", () => {
    expect([1, 2, 5, 11, 21, 22, 25, 112].map(days)).toEqual(["1 день", "2 дня", "5 дней", "11 дней", "21 день", "22 дня", "25 дней", "112 дней"]);
  });
});

describe("важные уведомления доходят", () => {
  it("каждый вид с SMS кто-то из модулей шлёт под его ключом", async () => {
    const source = await moduleSources();
    expect([...SMS_KINDS].filter((key) => !sentBy(source, key))).toEqual([]);
  });
});
