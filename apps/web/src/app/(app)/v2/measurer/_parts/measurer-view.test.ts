import { describe, expect, it } from "vitest";
import { completeSiteMeasurementSchema } from "@/modules/requests/client";
import { ru } from "@/i18n/ru";
import { siteVisitsView, type SiteVisit } from "./measurer-view";
import { doneRows, visitDetails } from "./visit-view";
import { centimeters, firstErrors, visitInput } from "./visit-input";

const t = ru.app.measurer;

const visit = (over: Partial<SiteVisit> = {}): SiteVisit => ({
  id: "sm1",
  status: "ASSIGNED",
  assignedAt: new Date("2026-11-20T10:00:00Z"),
  doneAt: null,
  request: { number: 18, title: "Кухня", city: "Астана", address: null },
  ...over,
});

describe("«Мои замеры» замерщика", () => {
  it("пусто — обучающий экран, без чипов", () => {
    expect(siteVisitsView([], undefined)).toEqual({ chips: [], rows: [], empty: "none" });
  });

  it("разделы «Назначены · N / Выполнены · N»; по умолчанию — назначенные, раздел из адреса", () => {
    const list = [visit(), visit({ id: "sm2", status: "DONE", doneAt: new Date("2026-11-21T10:00:00Z") })];
    const view = siteVisitsView(list, undefined);
    expect(view.chips.map((c) => [c.label, c.active, c.href])).toEqual([
      [t.list.chip(t.list.chips.assigned, 1), true, "/v2/measurer?show=assigned"],
      [t.list.chip(t.list.chips.done, 1), false, "/v2/measurer?show=done"],
    ]);
    expect(view.rows.map((r) => r.id)).toEqual(["sm1"]);
    expect(siteVisitsView(list, "done").rows.map((r) => r.id)).toEqual(["sm2"]);
    expect(siteVisitsView(list, "что-то").rows.map((r) => r.id)).toEqual(["sm1"]);
  });

  it("нет назначенных — открыты выполненные; пустой выбранный раздел — «в этом разделе пусто»", () => {
    const done = [visit({ status: "DONE", doneAt: new Date("2026-11-21T10:00:00Z") })];
    expect(siteVisitsView(done, undefined).rows).toHaveLength(1);
    expect(siteVisitsView(done, "assigned").empty).toBe("filter");
  });

  it("строка: «№18 · Кухня», ссылка на замер v2, место — адрес выезда или город и время", () => {
    const [row] = siteVisitsView([visit()], undefined).rows;
    expect(row?.title).toBe(ru.requests.requestTitle(18, "Кухня"));
    expect(row?.href).toBe("/v2/measurer/sm1");
    expect(row?.meta[0]).toBe("Астана");
    expect(row?.meta[1]).toContain(t.list.assignedAt("").trim());
    const withAddress = siteVisitsView([visit({ request: { number: 18, title: "Кухня", city: "Астана", address: "ул. Абая, 1" } })], undefined).rows[0];
    expect(withAddress?.meta[0]).toBe("ул. Абая, 1");
  });
});

describe("экран замера", () => {
  it("что в заявке — город и адрес выезда со ссылкой на карты, когда модуль его отдал", () => {
    const request = { number: 1, title: "Кухня", style: null, details: {}, city: "Астана", address: "ул. Абая, 1", desiredDate: null, wishes: "" };
    const rows = visitDetails(request);
    expect(rows.find((r) => r.map)?.value).toBe("ул. Абая, 1");
    expect(visitDetails({ ...request, address: null }).some((r) => r.map)).toBe(false);
  });

  it("итог: размеры строкой, заметки — только если есть", () => {
    expect(doneRows({ widthCm: 300, heightCm: 250, depthCm: null, notes: "" })).toEqual([{ label: t.visit.sizes, value: ru.requests.facts.sizeValue(300, 250) }]);
    expect(doneRows({ widthCm: 300, heightCm: 250, depthCm: 60, notes: "Труба" })).toHaveLength(2);
  });

  it("вход формы — то, что ждёт completeSiteMeasurement: сантиметры числами, пустая глубина — null", () => {
    const form = new FormData();
    form.set("widthCm", "320");
    form.set("heightCm", "260,5");
    form.set("depthCm", "");
    form.set("notes", "Труба в углу");
    expect(visitInput("sm1", form, ["f1"])).toEqual({ siteMeasurementId: "sm1", widthCm: 320, heightCm: 260.5, depthCm: null, notes: "Труба в углу", photoFileIds: ["f1"] });
    expect(centimeters(null)).toBeNull();
    expect(Number.isNaN(centimeters("abc"))).toBe(true);
  });

  it("ошибки схемы модуля — у полей: размер не целый и не задан", () => {
    const form = new FormData();
    form.set("widthCm", "320,5");
    const parsed = completeSiteMeasurementSchema.safeParse(visitInput("sm1", form, []));
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const errors = firstErrors(parsed.error);
    expect(errors.widthCm).toBe(ru.requests.validation.size);
    expect(errors.heightCm).toBe(ru.requests.validation.size);
    expect(errors.depthCm).toBeUndefined();
  });
});
