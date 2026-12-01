import { describe, expect, it } from "vitest";
import type { RequestDraft, VisualizationView } from "@/modules/ai/client";
import { stepInputSchema } from "@/modules/requests/client";
import { assistSteps, mergeView, parseAssisted, pendingIds, pickFields, previewRows } from "./ai-view";

const draft: RequestDraft = {
  furnitureTypeSlug: "kitchen",
  customType: null,
  style: "scandi",
  details: { widthCm: 320, heightCm: 270, facade: "mdf_enamel", hardware: "soft_close", color: "Белый, дуб", unknown: ["countertop"] },
  wishes: "Нужна подсветка",
};
const names = { kitchen: "Кухня" };
const types = [{ id: "t-kitchen", slug: "kitchen" }];

describe("previewRows — что показать покупателю на проверку", () => {
  it("только найденные поля, по-русски, словами v2 («Подскажет мастер») и в порядке мастера", () => {
    expect(previewRows(draft, names)).toEqual([
      { key: "furnitureType", label: "Что делаем", value: "Кухня" },
      { key: "style", label: "Стиль", value: "Скандинавский" },
      { key: "size", label: "Размеры", value: "ширина 320 см, высота 270 см" },
      { key: "facade", label: "Фасады", value: "МДФ эмаль" },
      { key: "hardware", label: "Фурнитура", value: "С доводчиками" },
      { key: "color", label: "Цвет", value: "Белый, дуб" },
      { key: "unknown", label: "Подскажет мастер", value: "столешница" },
      { key: "wishes", label: "Пожелания", value: "Нужна подсветка" },
    ]);
  });

  it("пустой черновик — пустой список", () => {
    expect(previewRows({ furnitureTypeSlug: null, customType: null, style: null, details: {}, wishes: "" }, names)).toEqual([]);
  });
});

describe("pickFields — переносится только отмеченное", () => {
  it("снятые поля не попадают в черновик", () => {
    expect(pickFields(draft, new Set(["furnitureType", "size", "facade"]))).toEqual({
      furnitureTypeSlug: "kitchen",
      customType: null,
      style: null,
      details: { widthCm: 320, heightCm: 270, facade: "mdf_enamel" },
      wishes: "",
    });
  });

  it("всё отмечено — черновик без изменений", () => {
    expect(pickFields(draft, new Set(previewRows(draft, names).map((r) => r.key)))).toEqual(draft);
  });
});

describe("assistSteps — шаги модуля requests, как переносил v1", () => {
  it("тип по справочнику, стиль, размеры и материалы (нераспознанное — «не знаю», пожелания — в описание); каждый шаг проходит схему модуля", () => {
    const steps = assistSteps(draft, types);
    expect(steps).toEqual([
      { screen: "type", furnitureTypeId: "t-kitchen", customType: null },
      { screen: "style", style: "scandi", styleNote: "" },
      { screen: "size", size: { mode: "known", widthCm: 320, heightCm: 270, depthCm: null } },
      { screen: "materials", facade: "mdf_enamel", countertop: "unknown", hardware: "soft_close", color: "Белый, дуб", extras: [], description: "Нужна подсветка" },
    ]);
    for (const step of steps) expect(stepInputSchema.safeParse(step).success).toBe(true);
  });

  it("незнакомый тип — свой вариант; размеры «не знаю»; без материалов шага материалов нет; пусто — ничего", () => {
    expect(assistSteps({ furnitureTypeSlug: null, customType: "Полка", style: null, details: { unknown: ["size"] }, wishes: "" }, types)).toEqual([
      { screen: "type", furnitureTypeId: null, customType: "Полка" },
      { screen: "size", size: { mode: "unknown" } },
    ]);
    expect(assistSteps({ furnitureTypeSlug: null, customType: null, style: null, details: {}, wishes: "" }, types)).toEqual([]);
  });
});

describe("метка «перенесено» и опрос иллюстраций", () => {
  it("метка — только короткая строка из латиницы и цифр", () => {
    expect(parseAssisted("m4k2x")).toBe("m4k2x");
    expect(parseAssisted(undefined)).toBeNull();
    expect(parseAssisted("../x")).toBeNull();
    expect(parseAssisted("a".repeat(17))).toBeNull();
  });

  const view = (id: string, status: VisualizationView["status"]): VisualizationView => ({ id, status, error: null, prompt: "", sourceFileId: null, createdAt: "", results: [] });

  it("ждут опроса только очередь и «рисуем»; обновлённая — на месте, новая — первой", () => {
    const items = [view("a", "QUEUED"), view("b", "RUNNING"), view("c", "DONE"), view("d", "FAILED")];
    expect(pendingIds(items)).toEqual(["a", "b"]);
    expect(mergeView(items, view("b", "DONE")).map((v) => `${v.id}:${v.status}`)).toEqual(["a:QUEUED", "b:DONE", "c:DONE", "d:FAILED"]);
    expect(mergeView(items, view("e", "QUEUED"))[0].id).toBe("e");
  });
});
