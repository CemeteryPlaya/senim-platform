import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import type { MeasurementListItem } from "@/modules/requests";
import { measurementsView, type AwaitingItem } from "./measurements-view";

const t = ru.app.masterMeasurements;

const item = (over: Partial<MeasurementListItem> & { id: string; scheduledAt?: Date }): MeasurementListItem => ({
  status: "SCHEDULED",
  scheduledAt: new Date("2026-12-05T10:00:00Z"),
  finalPrice: null,
  feeAccrued: null,
  result: null,
  offer: { status: "ACCEPTED", priceTiyn: 50_000_000n, measurementTerms: "FREE", measurementFee: null },
  request: { id: `r-${over.id}`, number: 7, title: "Шкаф", status: "MEASURING", address: null },
  ...over,
});

const awaiting: AwaitingItem = { offerId: "o1", requestId: "r1", number: 3, title: "Кухня", address: null };

describe("«Замеры» мастера", () => {
  it("выездов нет — обучающий пустой экран; ждущие назначения — отдельно, ссылкой на заявку", () => {
    const view = measurementsView([awaiting], [], undefined);
    expect(view.empty).toBe("none");
    expect(view.awaiting).toEqual([{ id: "o1", title: ru.requests.requestTitle(3, "Кухня"), href: "/v2/executor/requests/r1", address: null }]);
  });

  it("разделы: предстоящие (ближайший сверху), выполненные, без сделки и отменённые; первый непустой — по умолчанию", () => {
    const list = [
      item({ id: "late", scheduledAt: new Date("2026-12-09T10:00:00Z") }),
      item({ id: "soon", scheduledAt: new Date("2026-12-03T10:00:00Z") }),
      item({ id: "done", status: "DONE", finalPrice: 600_000 }),
      item({ id: "nodeal", status: "NO_DEAL", feeAccrued: 10_000 }),
    ];
    const view = measurementsView([], list, undefined);
    expect(view.rows.map((r) => r.id)).toEqual(["soon", "late"]);
    expect(view.chips.map((c) => c.label)).toEqual([t.list.chip(t.list.chips.upcoming, 2), t.list.chip(t.list.chips.done, 1), t.list.chip(t.list.chips.other, 1)]);
    expect(view.chips[1]?.href).toBe("/v2/executor/measurements?show=done");

    const done = measurementsView([], list, "done").rows[0];
    expect(done?.finalPriceTiyn).toBe(60_000_000n);
    expect(done?.status).toBeNull();
    const other = measurementsView([], list, "other").rows[0];
    expect(other?.status).toBe(t.status.NO_DEAL);
    expect(other?.feeTiyn).toBe(1_000_000n);
    expect(other?.href).toBe("/v2/executor/requests/r-nodeal");
  });

  it("только выполненные — открыт их раздел; пустой выбранный раздел — «в этом разделе пусто»", () => {
    const list = [item({ id: "done", status: "DONE" })];
    expect(measurementsView([], list, undefined).rows.map((r) => r.id)).toEqual(["done"]);
    expect(measurementsView([], list, "upcoming").empty).toBe("filter");
  });

  it("адрес — только если модуль его отдал", () => {
    const [row] = measurementsView([], [item({ id: "a", request: { id: "r", number: 1, title: "Шкаф", status: "MEASURING", address: "ул. Абая, 1" } })], undefined).rows;
    expect(row?.meta).toContain("ул. Абая, 1");
    expect(measurementsView([], [item({ id: "b" })], undefined).rows[0]?.meta).toHaveLength(1);
  });
});
