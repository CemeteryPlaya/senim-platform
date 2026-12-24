import { describe, expect, it } from "vitest";
import { forgetDraft, memoryKey, mergeSaved, restoreSaved } from "./wizard-memory";

describe("память ввода шага", () => {
  const initial = { city: "Астана", address: "", location: null as { lat: number; lng: number } | null };

  it("сохранённое ложится поверх начального: только известные ключи того же типа", () => {
    expect(mergeSaved(initial, { city: "Алматы", address: "пр. Абая, 10", location: { lat: 1, lng: 2 } })).toEqual({
      city: "Алматы",
      address: "пр. Абая, 10",
      location: { lat: 1, lng: 2 },
    });
    expect(mergeSaved({ ...initial, location: { lat: 1, lng: 2 } }, { location: null })).toMatchObject({ location: null });
    expect(mergeSaved(initial, { city: 5, extra: "x", location: "строка" })).toEqual(initial);
  });

  it("испорченное или чужое — начальное значение", () => {
    for (const saved of [null, "строка", 7, ["city"]]) expect(mergeSaved(initial, saved)).toEqual(initial);
  });

  it("список — только списком и только из своих элементов; без проверки элементов список не принимается", () => {
    const room = { note: "", files: [] as { id: string }[] };
    const items = { files: (v: unknown) => typeof v === "object" && v !== null && "id" in v };
    for (const saved of [null, {}, "строка", 7]) expect(mergeSaved(room, { files: saved }, items)).toEqual(room);
    expect(mergeSaved(room, { note: "текст", files: [{ id: "f1" }, null, 5, { x: 1 }, "f2"] }, items)).toEqual({ note: "текст", files: [{ id: "f1" }] });
    expect(mergeSaved(room, { files: [{ id: "f1" }] })).toEqual(room);
  });

  it("без sessionStorage (сервер, запрет) — ключ всё равно строится, забывание не падает", () => {
    expect(memoryKey("d1", "place")).toBe("senim.request-wizard:d1:place");
    expect(memoryKey(null, "start")).toMatch(/^senim\.request-wizard:new.*:start$/);
    expect(() => forgetDraft("d1")).not.toThrow();
  });

  it("изменённое до восстановления важнее сохранённого — у простых значений; вложенное — из сохранённого", () => {
    const start = { style: "", agree: false, note: "", type: { main: "" } };
    const now = { style: "loft", agree: true, note: "", type: { main: "kitchen" } };
    const saved = { style: "modern", agree: false, note: "из памяти", type: { main: "other" } };
    expect(restoreSaved(start, now, saved)).toEqual({ style: "loft", agree: true, note: "из памяти", type: { main: "other" } });
  });
});
