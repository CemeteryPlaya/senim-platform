import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { filterChips } from "./filters";
import { operatorHome, type QueueCounts } from "./home";

const t = ru.app.operator.home;

/** Дел нет: каждый тест поднимает только свои очереди. */
const QUIET: QueueCounts = { money: 0, failed: 0, registrations: 0, openDisputes: 0, kyc: 0, revocations: { count: 0, overdue: 0 }, stale: 0 };

describe("operatorHome: что требует внимания", () => {
  it("непустые очереди — по срочности, деньги первыми; адреса разделов v2", () => {
    const view = operatorHome({ ...QUIET, money: 2, failed: 3, registrations: 1, openDisputes: 3, kyc: 5, revocations: { count: 4, overdue: 0 }, stale: 11 });
    expect(view.todo).toEqual([
      { href: "/operator/money", text: "2 операции ждут документа банка" },
      { href: "/operator/money#failed", text: "3 операции отклонены банком" },
      { href: "/operator/executors", text: "1 регистрация ждёт проверки" },
      { href: "/operator/disputes", text: "3 открытых спора" },
      { href: "/operator/kyc", text: "5 мастеров ждут проверки документов" },
      { href: "/operator/consents", text: "Отзывы согласий: 4" },
      { href: "/operator/requests", text: "11 заявок без откликов дольше суток" },
    ]);
  });

  it("пустые очереди не попадают в «что требует внимания»: ни нулей, ни отдельной сводки", () => {
    const view = operatorHome({ ...QUIET, openDisputes: 1 });
    expect(view.todo.map((item) => item.href)).toEqual(["/operator/disputes"]);
    expect(view).not.toHaveProperty("tiles");
    expect(operatorHome(QUIET).todo).toEqual([]);
  });

  it("отзывы согласий: срок истёк — сказано у скольких; identity молчит — «нет связи», главная не падает", () => {
    expect(operatorHome({ ...QUIET, revocations: { count: 90, overdue: 7 } }).todo).toEqual([{ href: "/operator/consents", text: "Отзывы согласий: 90, срок истёк у 7" }]);
    expect(operatorHome({ ...QUIET, revocations: null }).todo).toEqual([{ href: "/operator/consents", text: "Отзывы согласий: нет связи" }]);
  });

  it("identity не ответил (kyc null) — строка «Документы мастеров: нет связи» на месте документов, остальное как было", () => {
    const view = operatorHome({ ...QUIET, money: 1, kyc: null, stale: 2 });
    expect(view.todo).toEqual([
      { href: "/operator/money", text: "1 операция ждёт документа банка" },
      { href: "/operator/kyc", text: t.kycUnavailable },
      { href: "/operator/requests", text: "2 заявки без откликов дольше суток" },
    ]);
    expect(t.kycUnavailable).toBe("Документы мастеров: нет связи");
  });
});

describe("filterChips: фильтр экрана оператора в адресе", () => {
  const OPTIONS = [
    { value: null, label: "Все" },
    { value: "PENDING", label: "На проверке" },
    { value: "APPROVED", label: "Подтверждённые" },
  ];

  it("без параметра выбран «Все»; ссылки — тот же экран с параметром", () => {
    expect(filterChips("/operator/executors", {}, "status", OPTIONS)).toEqual([
      { href: "/operator/executors", label: "Все", active: true },
      { href: "/operator/executors?status=PENDING", label: "На проверке", active: false },
      { href: "/operator/executors?status=APPROVED", label: "Подтверждённые", active: false },
    ]);
  });

  it("выбранный — по значению; прочие параметры сохраняются, курсор и страница сбрасываются", () => {
    const chips = filterChips("/operator/executors", { status: "PENDING", q: "Арман", before: "120", page: "3" }, "status", OPTIONS);
    expect(chips.map((chip) => chip.active)).toEqual([false, true, false]);
    expect(chips[0]?.href).toBe("/operator/executors?q=%D0%90%D1%80%D0%BC%D0%B0%D0%BD");
    expect(chips[2]?.href).toBe("/operator/executors?q=%D0%90%D1%80%D0%BC%D0%B0%D0%BD&status=APPROVED");
  });

  it("неизвестное или повторённое значение — выбран «Все»", () => {
    expect(filterChips("/operator/executors", { status: "HACK" }, "status", OPTIONS).map((chip) => chip.active)).toEqual([true, false, false]);
    expect(filterChips("/operator/executors", { status: ["PENDING", "APPROVED"] }, "status", OPTIONS)[0]?.active).toBe(true);
  });
});
