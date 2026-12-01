import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { FLOW_STEPS } from "@/modules/requests/client";
import { flowView } from "./flow-view";

const t = ru.app.preContractFlow;

describe("этапы заявки сценария до оферты на карточке сделки", () => {
  it("нет данных или путь ТЗ (текущего шага нет) — блока нет", () => {
    expect(flowView(null)).toBeNull();
    expect(flowView({ flow: "EXECUTOR_MEASURE", steps: [], current: null })).toBeNull();
  });

  it("шаги сценария по порядку: пройденные, текущий, будущие; сценарий строкой", () => {
    const steps = FLOW_STEPS.EXECUTOR_MEASURE;
    const view = flowView({ flow: "EXECUTOR_MEASURE", steps, current: "contract" });
    expect(view?.title).toBe(t.title);
    expect(view?.caption).toBe(t.flow(t.flows.EXECUTOR_MEASURE));
    const at = steps.indexOf("contract");
    expect(view?.items.map((i) => i.state)).toEqual(steps.map((_, i) => (i < at ? "done" : i === at ? "current" : "todo")));
    expect(view?.items[at]?.label).toBe(t.steps.contract);
  });

  it("слова — общие для покупателя и мастера: «оферта», не «договор»; без «отклик» и «исполнитель»", () => {
    const all = [...Object.values(t.steps), ...Object.values(t.flows), t.title, t.flow("x")];
    expect(all.filter((s) => /договор|отклик|исполнител|заказчик|платформ/i.test(s))).toEqual([]);
  });
});
