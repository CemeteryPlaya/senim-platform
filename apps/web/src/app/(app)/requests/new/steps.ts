import type { Segment } from "@/generated/prisma/enums";
import { formatDate } from "@/features/format/format";
import { buyerPreContract } from "@/i18n/ru/app/buyer-pre-contract";
import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { requests as requestsTexts } from "@/i18n/ru/requests";
import { formatMoney, type UploaderItem } from "@/kit";
import {
  SEGMENTS,
  stepInputSchema,
  WIZARD_SCREENS,
  type PriceHint,
  type RequestDetails,
  type StepFormInput,
  type WizardScreen,
} from "@/modules/requests/client";
import { todayAstana } from "@/platform/astana";
import { COUNTERTOPS, FACADES, HARDWARE, POPULAR_FURNITURE_TYPES, SEGMENT_NAMES, STYLES, type StyleKey } from "@/verticals/furniture";
import { to } from "../../_shell/paths";

// Чистая логика мастера заявки (без React и браузера): адреса шагов, «Назад», разбор полей формы шага в шаг модуля,
// ошибки у полей, начальные значения и сводка. Проверяет её steps.test.ts.

const t = requestsApp.wizard;

/** Всего шагов мастера (пять экранов модуля: start → segment → room → place → send). */
export const TOTAL_STEPS = WIZARD_SCREENS.length;

/** Варианты-заглушки выбора типа: «Другое» и «Свой вариант» (не id справочника). */
export const OTHER = "__other";
export const CUSTOM = "__custom";
/** Значение «не знаю» у материалов и «не нужна» у столешницы (как в схеме модуля). */
export const UNKNOWN = "unknown";
export const NO_COUNTERTOP = "none";

/** Адрес мастера: черновик и шаг, а до черновика — работа («Хочу похожее») или номер мастера (прямая заявка). */
export function wizardHref(params: { draft?: string | null; step?: WizardScreen | null; like?: string | null; executor?: number | null } = {}): string {
  const query = new URLSearchParams();
  if (params.draft) query.set("draft", params.draft);
  if (params.step) query.set("step", params.step);
  if (params.like) query.set("like", params.like);
  if (params.executor) query.set("executor", String(params.executor));
  const search = query.toString();
  return search ? `${to("/requests/new")}?${search}` : to("/requests/new");
}

/**
 * Экран после сохранённого (последний — снова последний). Шаги модуля, которые не экраны мастера (их сохраняет только
 * помощник ИИ v1), ведут на первый экран — дальше resumeIndex откроет сохранённый.
 */
export function nextScreen(screen: string): WizardScreen {
  const index = (WIZARD_SCREENS as readonly string[]).indexOf(screen);
  return index < 0 ? WIZARD_SCREENS[0] : WIZARD_SCREENS[Math.min(index + 1, TOTAL_STEPS - 1)];
}

/**
 * «Назад»: с первого шага прямой заявки — в профиль мастера («‹ Исполнитель №N», подпись модуля), обычной — к списку
 * заявок; дальше — на прошлый шаг того же черновика (его ответы сохранены).
 */
export function wizardBack(
  index: number,
  draftId: string | null,
  profile: { publicNumber: number; label: string } | null = null,
): { href: string; label: string } {
  if (index <= 0 || !draftId) {
    return profile ? { href: to(`/executors/${profile.publicNumber}`), label: profile.label } : { href: to("/requests"), label: t.backToList };
  }
  return { href: wizardHref({ draft: draftId, step: WIZARD_SCREENS[index - 1] }), label: t.steps[index - 1] };
}

/** Тексты модуля requests (словари v1: «исполнитель», «шаги мастера») → тексты экрана v2. Прочие — как есть. */
const V2_MESSAGES: ReadonlyMap<string, string> = new Map([
  [requestsTexts.validation.chooseOrUnknown, t.errors.chooseOrUnknown],
  [requestsTexts.errors.targetUnavailable, t.errors.targetUnavailable],
  [requestsTexts.errors.selfDeal, t.errors.selfDeal],
  [requestsTexts.errors.notDraft, t.errors.notDraft],
  [requestsTexts.errors.incomplete, t.errors.incomplete],
]);

export function v2Message(message: string): string {
  return V2_MESSAGES.get(message) ?? message;
}

/** Публичный номер мастера из адреса (`?executor=17`): только целое положительное, иначе `null`. */
export function parseExecutorNumber(raw: string | undefined): number | null {
  if (raw === undefined || !/^\d{1,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 ? n : null;
}

// ─── разбор формы шага ─────────────────────────────────────────────────────────────────────────────────────────────

/** То, что нужно от FormData (тесты передают её же). */
type Fields = Pick<FormData, "get" | "getAll">;

const text = (fd: Fields, name: string): string => {
  const value = fd.get(name);
  return typeof value === "string" ? value : "";
};

/** id загруженных файлов из скрытых полей по порядку. */
const ids = (fd: Fields, name: string): string[] => fd.getAll(name).filter((v): v is string => typeof v === "string");

/** Сантиметры из поля: пусто — null; «60,5» → 60.5 (схема модуля потребует целое и скажет об этом у поля). */
const centimeters = (value: string): number | null => (value.trim() === "" ? null : Number(value.trim().replace(",", ".")));

/** Тип мебели: плитка справочника, «Другое» → тип из списка или «Свой вариант» → текст. */
function typeFields(fd: Fields): { furnitureTypeId: string | null; customType: string | null } {
  const main = text(fd, "furnitureType");
  const sub = text(fd, "furnitureTypeOther");
  if (main !== OTHER) return { furnitureTypeId: main || null, customType: null };
  if (sub === CUSTOM) return { furnitureTypeId: null, customType: text(fd, "customType") };
  return { furnitureTypeId: sub || null, customType: null };
}

/** Блок «размеры и материалы»: отправляется, только если его открыли (поле `advanced` = "1"); иначе details не меняются. */
function advancedFields(fd: Fields) {
  if (text(fd, "advanced") !== "1") return null;
  const size =
    text(fd, "sizeMode") === "known"
      ? { mode: "known" as const, widthCm: centimeters(text(fd, "widthCm")), heightCm: centimeters(text(fd, "heightCm")), depthCm: centimeters(text(fd, "depthCm")) }
      : { mode: "unknown" as const };
  return { size, facade: text(fd, "facade") || UNKNOWN, countertop: text(fd, "countertop") || UNKNOWN, hardware: text(fd, "hardware") || UNKNOWN };
}

/** Поля формы шага → шаг модуля в «сыром» виде (его разбирает stepInputSchema — здесь и в действии на сервере). */
export function readStep(screen: WizardScreen, fd: Fields): StepFormInput {
  switch (screen) {
    case "start":
      return { screen, ...typeFields(fd), style: (text(fd, "style") || null) as StyleKey | null, advanced: advancedFields(fd) } as StepFormInput;
    case "segment":
      return { screen, segment: (text(fd, "segment") || undefined) as Segment } as StepFormInput;
    case "room":
      // Файлы проекта — всегда списком, пустой блок — `[]`: без поля модуль не трогает файлы проекта (форма v1), и
      // убрать проект было бы нельзя.
      return {
        screen,
        photoFileIds: ids(fd, "photoFileIds"),
        description: text(fd, "description"),
        designFileIds: ids(fd, "designFileIds"),
        designContactsConfirmed: text(fd, "designContactsConfirmed") === "on",
      };
    case "place":
      return { screen, city: text(fd, "city"), desiredDate: text(fd, "desiredDate") || null };
    case "send":
      return { screen };
  }
}

/**
 * Ошибки шага по полям (первое сообщение на поле) или `null`, если шаг верен. Ключ — имя поля формы: последний элемент
 * пути (`advanced.size.widthCm` → `widthCm`), ошибка без поля — `form`.
 */
export function stepErrors(screen: WizardScreen, fd: Fields, now: number = Date.now()): Record<string, string> | null {
  const parsed = stepInputSchema.safeParse(readStep(screen, fd));
  const errors: Record<string, string> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const names = issue.path.filter((p): p is string => typeof p === "string");
      const key = names.at(-1) ?? "form";
      errors[key] ??= v2Message(issue.message);
    }
  }
  // Желаемая дата — не раньше сегодняшней (Астана); схема модуля проверяет только формат даты.
  const date = screen === "place" ? text(fd, "desiredDate") : "";
  if (date !== "" && date < todayAstana(now)) errors.desiredDate ??= requestsApp.wizard.place.datePast;
  return Object.keys(errors).length > 0 ? errors : null;
}

/**
 * Онлайн-замер (сценарий «Онлайн-замер», флаг preContractFlows): размеры и фото стены с рулеткой обязательны — как
 * проверяет модуль при отправке (`selfMeasureComplete`), только сразу у шага. Первый шаг — ширина, высота и глубина;
 * шаг фото — хотя бы одно фото (ошибка шага `form`: у загрузчика поля ошибки нет). `null` — шаг верен.
 */
export function selfMeasureErrors(screen: WizardScreen, fd: Fields): Record<string, string> | null {
  const w = buyerPreContract.wizard;
  const errors: Record<string, string> = {};
  if (screen === "start") {
    for (const name of ["widthCm", "heightCm", "depthCm"] as const) {
      if (text(fd, "sizeMode") !== "known" || text(fd, name).trim() === "") errors[name] = w.sizeRequired[name];
    }
  }
  if (screen === "room" && ids(fd, "photoFileIds").length === 0) errors.form = w.photosRequired;
  return Object.keys(errors).length > 0 ? errors : null;
}

/** Размеры и материалы в онлайн-замере: блок открыт, размеры «знаю» — их нужно указать. */
export function selfMeasureAdvanced(state: AdvancedState): AdvancedState {
  return { ...state, open: true, sizeKnown: true };
}

// ─── начальные значения ────────────────────────────────────────────────────────────────────────────────────────────

export type FurnitureType = { id: string; slug: string; name: string };

/** Плитки частых заказов (по порядку `POPULAR_FURNITURE_TYPES`) и остальные типы справочника для «Другое». */
export function splitTypes(types: readonly FurnitureType[]): { popular: FurnitureType[]; rest: FurnitureType[] } {
  const popular = POPULAR_FURNITURE_TYPES.flatMap((slug) => types.filter((type) => type.slug === slug));
  return { popular, rest: types.filter((type) => !popular.includes(type)) };
}

/** Выбор типа из черновика: плитка, «Другое» + тип из списка или «Другое» + свой вариант. */
export function typeChoice(types: readonly FurnitureType[], saved: { furnitureTypeId: string | null; customType: string | null }) {
  const { popular } = splitTypes(types);
  if (saved.furnitureTypeId && popular.some((type) => type.id === saved.furnitureTypeId)) return { main: saved.furnitureTypeId, sub: "", custom: "" };
  if (saved.furnitureTypeId) return { main: OTHER, sub: saved.furnitureTypeId, custom: "" };
  if (saved.customType) return { main: OTHER, sub: CUSTOM, custom: saved.customType };
  return { main: "", sub: "", custom: "" };
}

export type AdvancedState = { open: boolean; sizeKnown: boolean; width: string; height: string; depth: string; facade: string; countertop: string; hardware: string };

/** Размеры и материалы из черновика; блок открыт сразу, если там что-то указано (сохранённое не прячется). */
export function advancedFrom(d: RequestDetails): AdvancedState {
  const unknown = new Set(d.unknown ?? []);
  const state = {
    sizeKnown: Boolean(d.widthCm),
    width: d.widthCm?.toString() ?? "",
    height: d.heightCm?.toString() ?? "",
    depth: d.depthCm?.toString() ?? "",
    facade: d.facade ?? UNKNOWN,
    // Столешница не выбрана и не помечена «не знаю» при указанных фасадах — значит, не нужна (как в v1).
    countertop: d.countertop ?? (unknown.has("countertop") || !d.facade ? UNKNOWN : NO_COUNTERTOP),
    hardware: d.hardware ?? UNKNOWN,
  };
  return { ...state, open: state.sizeKnown || unknown.size > 0 || d.facade !== undefined || d.countertop !== undefined || d.hardware !== undefined };
}

/** Варианты справочника материалов для списка: «не знаю» первым. */
export function materialOptions(book: Readonly<Record<string, { name: string }>>): { value: string; label: string }[] {
  return [{ value: UNKNOWN, label: t.unknown }, ...Object.entries(book).map(([value, o]) => ({ value, label: o.name }))];
}

export const STYLE_OPTIONS: { value: string; label: string }[] = Object.entries(STYLES).map(([value, s]) => ({ value, label: t.start.styleOption(s.name, s.hint) }));
export const FACADE_OPTIONS = materialOptions(FACADES);
export const COUNTERTOP_OPTIONS = [...materialOptions(COUNTERTOPS), { value: NO_COUNTERTOP, label: t.start.noCountertop }];
export const HARDWARE_OPTIONS = materialOptions(HARDWARE);

// ─── дизайн-проект ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Сохранённый файл проекта в черновике: вид и номер (из `getDraft().design`). */
export type SavedDesign = { id: string; kind: "image" | "pdf"; n: number };

/**
 * Файлы загрузчика проекта → строки `Uploader`: PDF — документом (значок и имя, превью нет), фото — превью. Сохранённые
 * подписаны по виду и номеру («Дизайн-проект, файл 1 (PDF)»), новые — именем выбранного файла (PDF — по расширению;
 * окончательно тип проверяет сервер по байтам).
 */
export function designItems(items: readonly UploaderItem[], saved: readonly SavedDesign[]): UploaderItem[] {
  const d = t.room.design;
  const byId = new Map(saved.map((f) => [f.id, f]));
  return items.map((item) => {
    const own = byId.get(item.id);
    const pdf = own ? own.kind === "pdf" : item.name.toLowerCase().endsWith(".pdf");
    const name = own ? (pdf ? d.pdf(own.n) : d.photo(own.n)) : item.name;
    if (!pdf) return { ...item, name, kind: "image" };
    // У документа превью нет: значок и имя файла.
    return {
      id: item.id,
      name,
      kind: "document",
      state: item.state,
      ...(item.progress !== undefined ? { progress: item.progress } : {}),
      ...(item.error !== undefined ? { error: item.error } : {}),
    };
  });
}

// ─── уровень ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Целые тенге подсказки цены → строка суммы (`formatMoney` берёт тиыны). */
const kzt = (value: number): string => formatMoney(BigInt(Math.round(value)) * 100n);

/**
 * Варианты уровня: название, что это значит и строка цены. Цена — по ценам материалов (`materials`, только при флаге
 * `materialsCalculator`: модуль отдаёт такую вилку лишь при включённом флаге, ADR-007) или по настоящим предложениям
 * мастеров (`offers`). Без вилки строки цены нет: что цену назовут мастера, сказано один раз в подзаголовке шага.
 */
export function segmentOptions(prices: Readonly<Record<Segment, PriceHint | null>>): { value: Segment; label: string; description: string }[] {
  const s = t.segment;
  return SEGMENTS.map((segment) => {
    const hint = prices[segment];
    const explain = `${requestsTexts.wizard.segment.explain[segment]}.`;
    if (!hint) return { value: segment, label: SEGMENT_NAMES[segment], description: explain };
    const price = hint.source === "materials" ? s.materials.price(kzt(hint.from), kzt(hint.to)) : s.price(kzt(hint.from), kzt(hint.to));
    return { value: segment, label: SEGMENT_NAMES[segment], description: `${explain} ${price}` };
  });
}

/**
 * Пояснение под вариантами (как `priceNote` v1): откуда вилки — по материалам (и для какого типового размера, если размеров
 * нет), по скольким предложениям мастеров; оговорка о точной цене — один раз. Без вилок — `null`.
 */
export function segmentPriceNote(prices: Readonly<Record<Segment, PriceHint | null>>): string | null {
  const m = t.segment.materials;
  const hints = SEGMENTS.flatMap((segment) => (prices[segment] ? [prices[segment]] : []));
  const offers = hints.reduce((n, h) => n + (h.source === "offers" ? h.count : 0), 0);
  const materials = hints.flatMap((h) => (h.source === "materials" ? [h] : []));
  const typical = materials.find((h) => h.typical)?.typical;
  const notes = [
    materials.length > 0 ? m.note : null,
    typical ? m.typicalSize(typical.productUnit === "lm" ? m.sizeLm(typical.widthCm) : m.sizeFront(typical.widthCm, typical.heightCm)) : null,
    // Фраза о точной цене уже есть в пояснении про предложения.
    offers > 0 ? t.segment.priceNote(offers) : materials.length > 0 ? m.exact : null,
  ].filter((x): x is string => x !== null);
  return notes.length > 0 ? notes.join(" ") : null;
}

// ─── прямая заявка и заявка заново ─────────────────────────────────────────────────────────────────────────────────

/** Без регистра и лишних пробелов, «ё» как «е». */
const cityWord = (city: string): string => city.trim().replace(/\s+/g, " ").toLowerCase().replace(/\u0451/g, "\u0435");

/** Введён другой город, чем у мастера. Недописанное название его города («Аст…») — ещё не другой город. */
export function otherCity(typed: string, master: string): boolean {
  const word = cityWord(typed);
  return word !== "" && cityWord(master) !== "" && !cityWord(master).startsWith(word);
}

/** Вида мебели нет среди указанных мастером. Мастер ничего не указал или это «свой вариант» — сравнивать не с чем. */
export function otherType(furnitureTypeId: string | null, specializations: readonly { id: string }[]): boolean {
  return furnitureTypeId !== null && specializations.length > 0 && !specializations.some((s) => s.id === furnitureTypeId);
}

/** Черновик из отменённой заявки: прямая стала заявкой всем; файлы проекта нужно приложить заново. */
export type Repeated = { toAll: boolean; designLeft: boolean };

/** Адрес черновика после «Отправить заново»: `repeated=1`, с пометками — `repeated=all,design`. */
export function repeatedHref(draftId: string, r: Repeated): string {
  const marks = [r.toAll && "all", r.designLeft && "design"].filter(Boolean).join(",") || "1";
  return `${wizardHref({ draft: draftId })}&${new URLSearchParams({ repeated: marks })}`;
}

export function parseRepeated(raw: string | undefined): Repeated | null {
  if (!raw) return null;
  const marks = raw.split(",");
  return { toAll: marks.includes("all"), designLeft: marks.includes("design") };
}

// ─── сводка ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** То, что сводке нужно от черновика (подмножество `Draft` модуля). */
export type SummaryDraft = {
  id: string;
  title: string;
  style: string | null;
  details: RequestDetails;
  segment: Segment | null;
  photos: readonly { id: string; src: string }[];
  city: string;
  desiredDate: Date | null;
  /** Свой дизайн-проект покупателя (`getDraft().design`): в сводке — число файлов. */
  design: readonly { id: string }[];
};

/** `key` — что это за строка: подпись «Не указано» бывает у нескольких строк. */
export type SummaryRow = { key: string; label: string; value: string; href: string };

type MissingKey = keyof typeof t.send.missing.names;

/**
 * Строки сводки последнего шага: каждая ведёт на шаг, где её поменять. Показано только то, что человек указал;
 * неуказанное (стиль «не важно», размеры «не знаю», без фото, без даты…) — последними строками «Не указано: …», по одной
 * на шаг: каждая ведёт на свой. Материалы — только указанные.
 */
export function summaryRows(draft: SummaryDraft): SummaryRow[] {
  const s = t.send;
  const d = draft.details;
  const at = (screen: WizardScreen) => wizardHref({ draft: draft.id, step: screen });
  const missing = new Map<WizardScreen, MissingKey[]>();
  /** Строка, если значение есть; иначе — пометка в «Не указано». */
  const row = (key: MissingKey, label: string, value: string | null, screen: WizardScreen): SummaryRow | null => {
    if (value) return { key, label, value, href: at(screen) };
    missing.set(screen, [...(missing.get(screen) ?? []), key]);
    return null;
  };
  const style = draft.style && draft.style in STYLES ? STYLES[draft.style as StyleKey].name : null;
  const rows: (SummaryRow | null)[] = [
    { key: "type", label: s.type, value: draft.title, href: at("start") },
    row("style", s.style, style, "start"),
    row("size", s.size, d.widthCm ? s.sizeValue(d.widthCm, d.heightCm, d.depthCm) : null, "start"),
    d.facade ? { key: "facade", label: s.facade, value: FACADES[d.facade].name, href: at("start") } : null,
    d.countertop ? { key: "countertop", label: s.countertop, value: COUNTERTOPS[d.countertop].name, href: at("start") } : null,
    d.hardware ? { key: "hardware", label: s.hardware, value: HARDWARE[d.hardware].name, href: at("start") } : null,
    row("segment", s.segment, draft.segment ? SEGMENT_NAMES[draft.segment] : null, "segment"),
    row("photos", s.photos, draft.photos.length > 0 ? s.photosCount(draft.photos.length) : null, "room"),
    draft.design.length > 0 ? { key: "design", label: s.design, value: s.designCount(draft.design.length), href: at("room") } : null,
    d.description ? { key: "description", label: s.description, value: d.description, href: at("room") } : null,
    { key: "city", label: s.city, value: draft.city, href: at("place") },
    row("date", s.date, draft.desiredDate ? formatDate(draft.desiredDate) : null, "place"),
  ];
  for (const [screen, keys] of missing) {
    rows.push({ key: `missing-${screen}`, label: s.missing.label, value: s.missing.list(keys.map((k) => s.missing.names[k])), href: at(screen) });
  }
  return rows.filter((r): r is SummaryRow => r !== null);
}

/** Сноска под сводкой: кто увидит заявку. */
export function sendFootnote(segment: Segment | null, direct: string | null): string {
  if (direct !== null) return t.send.footnoteDirect(direct);
  return segment ? t.send.footnote(SEGMENT_NAMES[segment]) : "";
}
