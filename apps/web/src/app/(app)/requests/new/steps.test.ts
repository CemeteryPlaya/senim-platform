import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { otherCity, otherCityTyped } from "@/platform/city-key";
import {
  advancedFrom,
  CUSTOM,
  designItems,
  nextScreen,
  OTHER,
  otherType,
  parseExecutorNumber,
  parseRepeated,
  repeatedHref,
  readStep,
  segmentOptions,
  segmentPriceNote,
  selfMeasureAdvanced,
  selfMeasureErrors,
  sendFootnote,
  splitTypes,
  stepErrors,
  summaryRows,
  typeChoice,
  v2Message,
  wizardBack,
  wizardHref,
} from "./steps";

const t = ru.app.requests.wizard;
const v = ru.requests.validation;

const form = (fields: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const one of Array.isArray(value) ? value : [value]) fd.append(name, one);
  return fd;
};

const TYPES = [
  { id: "k", slug: "kitchen", name: "Кухня" },
  { id: "t", slug: "table", name: "Стол" },
  { id: "w", slug: "wardrobe", name: "Шкаф-купе" },
];

describe("адреса и шаги мастера", () => {
  it("wizardHref: черновик и шаг, до черновика — работа или номер мастера", () => {
    expect(wizardHref()).toBe("/requests/new");
    expect(wizardHref({ draft: "d1", step: "room" })).toBe("/requests/new?draft=d1&step=room");
    expect(wizardHref({ executor: 17 })).toBe("/requests/new?executor=17");
    expect(wizardHref({ like: "p 1" })).toBe("/requests/new?like=p+1");
  });

  it("nextScreen: по порядку пяти экранов, последний — снова последний; не экран мастера — первый", () => {
    expect(["start", "segment", "room", "place", "send"].map(nextScreen)).toEqual(["segment", "room", "place", "send", "send"]);
    expect(nextScreen("materials")).toBe("start");
  });

  it("«Назад»: с первого шага и до черновика — «Заявки», дальше — прошлый шаг с его названием", () => {
    expect(wizardBack(0, "d1")).toEqual({ href: "/requests", label: t.backToList });
    expect(wizardBack(2, null)).toEqual({ href: "/requests", label: t.backToList });
    expect(wizardBack(3, "d1")).toEqual({ href: "/requests/new?draft=d1&step=room", label: t.steps[2] });
  });

  it("«Назад» с первого шага прямой заявки — в профиль мастера с подписью модуля; дальше — как обычно", () => {
    const profile = { publicNumber: 17, label: "Исполнитель №17" };
    expect(wizardBack(0, null, profile)).toEqual({ href: "/executors/17", label: "Исполнитель №17" });
    expect(wizardBack(0, "d1", profile)).toEqual({ href: "/executors/17", label: "Исполнитель №17" });
    expect(wizardBack(1, "d1", profile)).toEqual({ href: "/requests/new?draft=d1&step=start", label: t.steps[0] });
  });

  it("тексты модуля (словари v1) — словами экрана v2: «мастер» — человек, без «исполнителя»", () => {
    const e = ru.requests.errors;
    for (const message of [v.chooseOrUnknown, e.targetUnavailable, e.selfDeal, e.notDraft, e.incomplete]) {
      expect(v2Message(message)).not.toBe(message);
      expect(v2Message(message)).not.toMatch(/исполнител|мастера? (перед|её больше)/i);
    }
    expect(v2Message(e.notDraft)).toBe(t.errors.notDraft);
    expect(v2Message("Другой текст")).toBe("Другой текст");
    expect(stepErrors("start", form({ furnitureType: "k", advanced: "1", facade: "xxx" }))).toEqual({ facade: t.errors.chooseOrUnknown });
  });

  it("номер мастера из адреса: только целое положительное", () => {
    expect(parseExecutorNumber("17")).toBe(17);
    for (const raw of [undefined, "", "0", "-3", "1.5", "17abc", "1e3", "1234567890"]) expect(parseExecutorNumber(raw)).toBeNull();
  });
});

describe("разбор формы шага и ошибки у полей", () => {
  it("шаг 1: плитка, «Другое» → тип из списка, «Свой вариант» → текст; стиль «не важно» — null", () => {
    expect(readStep("start", form({ furnitureType: "k", style: "" }))).toEqual({ screen: "start", furnitureTypeId: "k", customType: null, style: null, advanced: null });
    expect(readStep("start", form({ furnitureType: OTHER, furnitureTypeOther: "t", style: "loft" }))).toMatchObject({ furnitureTypeId: "t", customType: null, style: "loft" });
    expect(readStep("start", form({ furnitureType: OTHER, furnitureTypeOther: CUSTOM, customType: "Кровать-чердак" }))).toMatchObject({
      furnitureTypeId: null,
      customType: "Кровать-чердак",
    });
  });

  it("шаг 1: без выбора — ошибка у типа; размеры открыты — ошибка у ширины по имени поля", () => {
    expect(stepErrors("start", form({}))).toEqual({ furnitureTypeId: v.typeRequired });
    expect(stepErrors("start", form({ furnitureType: OTHER, furnitureTypeOther: CUSTOM, customType: "" }))).toEqual({ furnitureTypeId: v.typeRequired });
    const advanced = { furnitureType: "k", advanced: "1", sizeMode: "known", widthCm: "abc", facade: "unknown", countertop: "none", hardware: "unknown" };
    expect(stepErrors("start", form(advanced))).toEqual({ widthCm: v.size });
    expect(stepErrors("start", form({ ...advanced, widthCm: "300" }))).toBeNull();
    expect(readStep("start", form({ ...advanced, widthCm: "300", heightCm: "" }))).toMatchObject({
      advanced: { size: { mode: "known", widthCm: 300, heightCm: null, depthCm: null }, facade: "unknown", countertop: "none" },
    });
  });

  it("шаг 2: уровень обязателен", () => {
    expect(stepErrors("segment", form({}))).toEqual({ segment: v.segmentRequired });
    expect(stepErrors("segment", form({ segment: "COMFORT" }))).toBeNull();
  });

  it("шаг 3: фото — id загруженных файлов по порядку; всё необязательно", () => {
    expect(readStep("room", form({ photoFileIds: ["a", "b"], description: "до потолка" }))).toEqual({
      screen: "room",
      photoFileIds: ["a", "b"],
      description: "до потолка",
      designFileIds: [],
      designContactsConfirmed: false,
    });
    expect(stepErrors("room", form({}))).toBeNull();
  });

  it("шаг 3: дизайн-проект — id файлов по порядку и отметка; пустой блок — всегда пустой список (убрать все)", () => {
    expect(readStep("room", form({ designFileIds: ["d1", "d2"], designContactsConfirmed: "on" }))).toMatchObject({
      designFileIds: ["d1", "d2"],
      designContactsConfirmed: true,
    });
    // Без файлов форма всё равно шлёт пустой список: отсутствие поля модуль понимает как «не трогать файлы проекта».
    expect(readStep("room", form({ description: "" }))).toMatchObject({ designFileIds: [], designContactsConfirmed: false });
    expect(stepErrors("room", form({ designFileIds: ["d1"], designContactsConfirmed: "on" }))).toBeNull();
  });

  it("шаг 3: файлы проекта без отметки — ошибка у отметки", () => {
    expect(stepErrors("room", form({ designFileIds: ["d1"] }))).toEqual({ designContactsConfirmed: v.designContactsRequired });
    expect(stepErrors("room", form({ designContactsConfirmed: "on" }))).toBeNull();
  });

  it("загрузчик проекта: сохранённые файлы — подпись по виду и номеру, PDF — документом; новые PDF — по имени", () => {
    const d = t.room.design;
    const items = designItems(
      [
        { id: "f1", name: "x", state: "done", previewUrl: "/f1" },
        { id: "f2", name: "y", state: "done", previewUrl: "/f2" },
        { id: "local", name: "План.PDF", state: "uploading", progress: 40 },
        { id: "local2", name: "кухня.jpg", state: "error", error: "Сбой", previewUrl: "blob:1" },
      ],
      [
        { id: "f1", kind: "pdf", n: 1 },
        { id: "f2", kind: "image", n: 2 },
      ],
    );
    expect(items).toEqual([
      { id: "f1", name: d.pdf(1), kind: "document", state: "done" },
      { id: "f2", name: d.photo(2), kind: "image", state: "done", previewUrl: "/f2" },
      { id: "local", name: "План.PDF", kind: "document", state: "uploading", progress: 40 },
      { id: "local2", name: "кухня.jpg", kind: "image", state: "error", error: "Сбой", previewUrl: "blob:1" },
    ]);
  });

  it("шаг 4 (ADR-016): только город и дата; поля адреса, точки, района и ЖК в шаг не попадают", () => {
    expect(stepErrors("place", form({ city: "" }))).toEqual({ city: v.cityRequired });
    const fields = { city: "Астана", desiredDate: "", address: "ул. Достык, 5", district: "Есиль", complex: "ЖК", lat: "51.1", lng: "71.4" };
    expect(readStep("place", form(fields))).toEqual({ screen: "place", city: "Астана", desiredDate: null });
    expect(stepErrors("place", form(fields))).toBeNull();
  });
});

describe("начальные значения", () => {
  it("частые заказы — по порядку справочника вертикали, остальное — под «Другое»", () => {
    expect(splitTypes(TYPES)).toEqual({ popular: [TYPES[0], TYPES[2]], rest: [TYPES[1]] });
  });

  it("выбор типа из черновика", () => {
    expect(typeChoice(TYPES, { furnitureTypeId: "k", customType: null })).toEqual({ main: "k", sub: "", custom: "" });
    expect(typeChoice(TYPES, { furnitureTypeId: "t", customType: null })).toEqual({ main: OTHER, sub: "t", custom: "" });
    expect(typeChoice(TYPES, { furnitureTypeId: null, customType: "Кровать" })).toEqual({ main: OTHER, sub: CUSTOM, custom: "Кровать" });
    expect(typeChoice(TYPES, { furnitureTypeId: null, customType: null })).toEqual({ main: "", sub: "", custom: "" });
  });

  it("размеры и материалы: блок открыт, если что-то указано; столешница при фасадах без неё — «не нужна»", () => {
    expect(advancedFrom({})).toMatchObject({ open: false, sizeKnown: false, facade: "unknown", countertop: "unknown" });
    expect(advancedFrom({ widthCm: 240, facade: "ldsp" })).toMatchObject({ open: true, sizeKnown: true, width: "240", facade: "ldsp", countertop: "none" });
    expect(advancedFrom({ unknown: ["size"] })).toMatchObject({ open: true, sizeKnown: false });
  });
});

describe("уровень", () => {
  const prices = {
    ECONOMY: null,
    COMFORT: { source: "offers" as const, from: 400_000, to: 900_000, count: 4 },
    PREMIUM: { source: "materials" as const, from: 1, to: 2, typical: null },
  };

  it("цена — по предложениям мастеров и (флаг materialsCalculator) по материалам; без вилки строки цены нет", () => {
    const [economy, comfort, premium] = segmentOptions(prices);
    expect(economy.description).toBe(`${ru.requests.wizard.segment.explain.ECONOMY}.`);
    expect(comfort.description).toContain(t.segment.price(formatMoney(40_000_000n), formatMoney(90_000_000n)));
    expect(premium.description).toBe(`${ru.requests.wizard.segment.explain.PREMIUM}. ${t.segment.materials.price(formatMoney(100n), formatMoney(200n))}`);
    for (const o of segmentOptions(prices)) expect(o.description).not.toContain("назовут");
    expect(t.segment.lead).toContain("назовут цену");
    expect(JSON.stringify(segmentOptions(prices))).not.toMatch(/демо/i);
    // Вилки и по материалам, и по предложениям: откуда «примерно по материалам» и сколько предложений; о точной цене — один раз.
    expect(segmentPriceNote(prices)).toBe(`${t.segment.materials.note} ${t.segment.priceNote(4)}`);
    expect(segmentPriceNote({ ...prices, COMFORT: null })).toBe(`${t.segment.materials.note} ${t.segment.materials.exact}`);
    expect(segmentPriceNote({ ECONOMY: null, COMFORT: null, PREMIUM: { source: "materials", from: 1, to: 2, typical: { productUnit: "lm", widthCm: 300, heightCm: 0 } } })).toBe(
      `${t.segment.materials.note} ${t.segment.materials.typicalSize(t.segment.materials.sizeLm(300))} ${t.segment.materials.exact}`,
    );
    expect(segmentPriceNote({ ECONOMY: null, COMFORT: null, PREMIUM: { source: "materials", from: 1, to: 2, typical: { productUnit: "front_m2", widthCm: 120, heightCm: 200 } } })).toContain(
      t.segment.materials.sizeFront(120, 200),
    );
    expect(segmentPriceNote({ ...prices, PREMIUM: null })).toBe(t.segment.priceNote(4));
    expect(t.segment.priceNote(4)).toMatch(/^Вилка — по 4 предложениям мастеров .* Точную цену назовут мастера.$/);
    expect(t.segment.priceNote(1)).toContain("по 1 предложению ");
    expect(t.segment.priceNote(21)).toContain("по 21 предложению ");
    expect(segmentPriceNote({ ECONOMY: null, COMFORT: null, PREMIUM: null })).toBeNull();
  });
});

describe("сводка", () => {
  const draft = {
    id: "d1",
    title: "Кухня",
    style: "loft",
    details: { widthCm: 300, depthCm: 60, facade: "ldsp" as const, description: "до потолка" },
    segment: "COMFORT" as const,
    photos: [{ id: "f1", src: "/x.jpg" }],
    city: "Астана",
    desiredDate: null,
    design: [],
  };

  it("свой дизайн-проект — строкой с числом файлов на шаг «Фото»; без проекта строки нет", () => {
    const rows = summaryRows({ ...draft, design: [{ id: "d1" }, { id: "d2" }] });
    const i = rows.findIndex((r) => r.label === t.send.design);
    expect(rows[i]).toMatchObject({ value: "2 файла" });
    expect(rows[i]?.href.split("step=")[1]).toBe("room");
    expect(rows[i - 1]?.label).toBe(t.send.photos);
    expect(summaryRows({ ...draft, design: [{ id: "d1" }] }).find((r) => r.label === t.send.design)?.value).toBe("1 файл");
    expect(summaryRows(draft).some((r) => r.label === t.send.design)).toBe(false);
  });

  it("каждая строка ведёт на свой шаг; материалы — только указанные", () => {
    const rows = summaryRows(draft);
    const s = t.send;
    expect(rows.map((r) => [r.key, r.label, r.value, r.href.split("step=")[1]])).toEqual([
      ["type", s.type, "Кухня", "start"],
      ["style", s.style, "Лофт", "start"],
      ["size", s.size, s.sizeValue(300, undefined, 60), "start"],
      ["facade", s.facade, "ЛДСП", "start"],
      ["segment", s.segment, "Комфорт", "segment"],
      ["photos", s.photos, s.photosCount(1), "room"],
      ["description", s.description, "до потолка", "room"],
      ["city", s.city, "Астана", "place"],
      ["missing-place", s.missing.label, "Дата", "place"],
    ]);
  });

  it("строки «Адрес» в сводке нет — только город (ADR-016)", () => {
    expect(summaryRows(draft).some((r) => r.label === ru.app.requests.wizard.send.city)).toBe(true);
    expect(summaryRows(draft).map((r) => r.label)).not.toContain("Адрес");
  });

  it("неуказанное — последними строками «Не указано: …», по одной на шаг; каждая ведёт на свой", () => {
    const rows = summaryRows({ ...draft, style: null, details: {}, photos: [] });
    for (const label of [t.send.size, t.send.style, t.send.photos, t.send.date]) expect(rows.some((r) => r.label === label)).toBe(false);
    expect(rows.slice(-3).map((r) => [r.key, r.label, r.value, r.href.split("step=")[1]])).toEqual([
      ["missing-start", t.send.missing.label, "Стиль, размеры", "start"],
      ["missing-room", t.send.missing.label, "Фото", "room"],
      ["missing-place", t.send.missing.label, "Дата", "place"],
    ]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    // Всё указано — строки «Не указано» нет.
    const full = summaryRows({ ...draft, desiredDate: new Date("2026-12-20T00:00:00Z") });
    expect(full.some((r) => r.label === t.send.missing.label)).toBe(false);
  });

  it("сноска: прямой заявке — кто её увидит, тендеру — мастера уровня", () => {
    expect(sendFootnote("COMFORT", null)).toBe(t.send.footnote("Комфорт"));
    expect(sendFootnote("COMFORT", "Исполнитель №17")).toBe(t.send.footnoteDirect("Исполнитель №17"));
  });
});

describe("прямая заявка: расхождение с мастером", () => {
  it.each([
    ["Астана", false],
    [" астана ", false],
    ["Аст", false],
    ["", false],
    ["Алматы", true],
    ["Астана 2", true],
  ])("город «%s» при мастере из Астаны: другой — %s", (typed, other) => {
    expect(otherCityTyped(typed, "Астана")).toBe(other);
  });

  it("«ё» и «е», лишние пробелы — тот же город; у мастера города нет — не предупреждаем", () => {
    expect(otherCity("Семёновка  Южная", "семеновка южная")).toBe(false);
    expect(otherCity("Алматы", "")).toBe(false);
    expect(otherCity("Алматы", "г. Алматы")).toBe(false);
    expect(otherCity("город Астана", "Алматы")).toBe(true);
  });

  it.each([
    ["Ақтау", "Актау"],
    ["Усть Каменогорск", "г. Усть-Каменогорск"],
    ["Өскемен", "Усть-Каменогорск"],
    ["Қарағанды", "Караганда"],
    ["Нур-Султан", "Астана"],
  ])("«%s» и «%s» — один город", (a, b) => {
    expect(otherCity(a, b)).toBe(false);
    expect(otherCity(b, a)).toBe(false);
    expect(otherCityTyped(a, b)).toBe(false);
  });

  it("«Темир» и «Темиртау» — разные города; пока город набирают, начало названия другим не считается", () => {
    expect(otherCity("Темир", "Темиртау")).toBe(true);
    expect(otherCityTyped("Темир", "Темиртау")).toBe(false);
  });

  it("вид мебели: мастер его не указал — другой; «свой вариант» и мастер без специализаций — нет", () => {
    expect(otherType("k", [{ id: "t" }])).toBe(true);
    expect(otherType("k", [{ id: "t" }, { id: "k" }])).toBe(false);
    expect(otherType("k", [])).toBe(false);
    expect(otherType(null, [{ id: "t" }])).toBe(false);
  });
});

describe("заявка заново: пометки в адресе черновика", () => {
  it.each([
    [{ toAll: false, designLeft: false }],
    [{ toAll: true, designLeft: false }],
    [{ toAll: false, designLeft: true }],
    [{ toAll: true, designLeft: true }],
  ])("%o", (marks) => {
    const url = new URL(repeatedHref("d1", marks), "https://example.com");
    expect([url.pathname, url.searchParams.get("draft"), url.searchParams.get("step")]).toEqual(["/requests/new", "d1", null]);
    expect(parseRepeated(url.searchParams.get("repeated") ?? undefined)).toEqual(marks);
  });

  it("пометки нет — плашки нет", () => {
    expect(parseRepeated(undefined)).toBeNull();
  });
});

describe("тексты мастера", () => {
  it("нет запрещённых слов", () => {
    expect(JSON.stringify(ru.app.requests)).not.toMatch(/демо|комисси|эскроу|тестов|платформ/i);
  });
});

describe("желаемая дата заявки: не раньше сегодняшней (Астана, UTC+5)", () => {
  const now = Date.UTC(2026, 10, 16, 20, 30); // 16.11 20:30 UTC = 17.11 01:30 в Астане

  it("вчерашняя дата — ошибка у поля, сегодняшняя и дальше — нет, пустая — нет", () => {
    const place = (desiredDate: string) => form({ city: "Астана", desiredDate });
    expect(stepErrors("place", place("2026-11-16"), now)).toEqual({ desiredDate: t.place.datePast });
    expect(stepErrors("place", place("2026-11-17"), now)).toBeNull();
    expect(stepErrors("place", place("2027-01-01"), now)).toBeNull();
    expect(stepErrors("place", place(""), now)).toBeNull();
  });
});

describe("онлайн-замер (флаг preContractFlows): размеры и фото обязательны", () => {
  const w = ru.app.buyerPreContract.wizard;

  it("первый шаг: без размеров — ошибка у каждого поля; все три указаны — верно", () => {
    expect(selfMeasureErrors("start", form({ advanced: "1", sizeMode: "known", widthCm: "240", heightCm: "", depthCm: "" }))).toEqual({
      heightCm: w.sizeRequired.heightCm,
      depthCm: w.sizeRequired.depthCm,
    });
    expect(selfMeasureErrors("start", form({}))).toEqual(w.sizeRequired);
    expect(selfMeasureErrors("start", form({ advanced: "1", sizeMode: "known", widthCm: "240", heightCm: "260", depthCm: "60" }))).toBeNull();
  });

  it("шаг фото: без фото — ошибка шага; с фото — верно; другие шаги не проверяются", () => {
    expect(selfMeasureErrors("room", form({ description: "" }))).toEqual({ form: w.photosRequired });
    expect(selfMeasureErrors("room", form({ photoFileIds: ["f1"] }))).toBeNull();
    expect(selfMeasureErrors("place", form({}))).toBeNull();
  });

  it("блок размеров открыт и «знаю размеры» — сохранённые значения не теряются", () => {
    const state = selfMeasureAdvanced(advancedFrom({ widthCm: 240 }));
    expect(state).toMatchObject({ open: true, sizeKnown: true, width: "240" });
    expect(selfMeasureAdvanced(advancedFrom({}))).toMatchObject({ open: true, sizeKnown: true, width: "" });
  });
});
