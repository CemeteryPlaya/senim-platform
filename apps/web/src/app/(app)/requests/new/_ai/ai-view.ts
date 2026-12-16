import { requests as requestsApp } from "@/i18n/ru/app/requests";
import type { DraftDetails, RequestDraft, VisualizationView } from "@/modules/ai/client";
import type { StepFormInput } from "@/modules/requests/client";
import { COUNTERTOPS, FACADES, HARDWARE, STYLES } from "@/verticals/furniture/catalog";

// Чистая логика помощника ИИ мастера заявки v2 (флаг `ai`), перенесена из v1 (`_components/ai-assistant/preview.ts`,
// `visualization-state.ts`, `requests/new/AssistantApply.tsx`): что показать на проверку, что перенести и какими шагами
// модуля requests, как сливать опрос иллюстраций. Проверяет ai-view.test.ts.

const t = requestsApp.wizard.ai.describe;

/** Поля черновика помощника, которые покупатель видит и может снять перед переносом в заявку. */
export type PreviewKey = keyof typeof t.fields;

export type PreviewRow = { key: PreviewKey; label: string; value: string };

/** Найденные помощником поля по-русски и по порядку мастера; пустые не показываются. */
export function previewRows(draft: RequestDraft, furnitureNames: Readonly<Record<string, string>>): PreviewRow[] {
  const d = draft.details;
  const values: [PreviewKey, string | null | undefined][] = [
    ["furnitureType", draft.furnitureTypeSlug && (furnitureNames[draft.furnitureTypeSlug] ?? draft.furnitureTypeSlug)],
    ["customType", draft.customType],
    ["style", draft.style && STYLES[draft.style].name],
    ["size", t.sizeValue(d.widthCm, d.heightCm, d.depthCm)],
    ["facade", d.facade && FACADES[d.facade].name],
    ["countertop", d.countertop && COUNTERTOPS[d.countertop].name],
    ["hardware", d.hardware && HARDWARE[d.hardware].name],
    ["color", d.color],
    ["unknown", d.unknown?.map((k) => t.unknownValue[k]).join(", ")],
    ["wishes", draft.wishes],
  ];
  return values.filter((entry): entry is [PreviewKey, string] => Boolean(entry[1])).map(([key, value]) => ({ key, label: t.fields[key], value }));
}

/** Черновик только с отмеченными полями: снятое не переносится в заявку. */
export function pickFields(draft: RequestDraft, keys: ReadonlySet<PreviewKey>): RequestDraft {
  const has = (k: PreviewKey) => keys.has(k);
  return {
    furnitureTypeSlug: has("furnitureType") ? draft.furnitureTypeSlug : null,
    customType: has("customType") ? draft.customType : null,
    style: has("style") ? draft.style : null,
    details: pickDetails(draft.details, has),
    wishes: has("wishes") ? draft.wishes : "",
  };
}

/** Размеры — одной отметкой «size»; остальные поля — своей отметкой, пустые не переносятся. */
function pickDetails(d: DraftDetails, has: (k: PreviewKey) => boolean): DraftDetails {
  const details: DraftDetails = {};
  const copy = <K extends keyof DraftDetails>(key: K, keep: boolean) => {
    if (keep) details[key] = d[key];
  };
  for (const key of ["widthCm", "heightCm", "depthCm"] as const) copy(key, has("size") && d[key] !== undefined);
  for (const key of ["facade", "countertop", "hardware", "color", "unknown"] as const) copy(key, has(key) && Boolean(d[key]));
  return details;
}

/** Шаги модуля requests, которые сохраняет только помощник (не экраны мастера). */
export const ASSIST_SCREENS = ["type", "style", "size", "materials"] as const;

/**
 * Подтверждённые поля → шаги модуля requests (`type`, `style`, `size`, `materials`), как переносил v1 (`AssistantApply`):
 * тип — по slug справочника, иначе свой вариант; размеры «не знаю» — если помощник так понял; материал, который он не
 * распознал, — «не знаю» (покупатель проверит на первом шаге); пожелания — в описание.
 */
export function assistSteps(d: RequestDraft, types: readonly { id: string; slug: string }[]): StepFormInput[] {
  const typeId = types.find((x) => x.slug === d.furnitureTypeSlug)?.id ?? null;
  const unknown = new Set(d.details.unknown ?? []);
  const steps: (StepFormInput | null)[] = [
    typeId || d.customType ? { screen: "type", furnitureTypeId: typeId, customType: typeId ? null : d.customType } : null,
    d.style ? { screen: "style", style: d.style, styleNote: "" } : null,
    d.details.widthCm
      ? { screen: "size", size: { mode: "known", widthCm: d.details.widthCm, heightCm: d.details.heightCm ?? null, depthCm: d.details.depthCm ?? null } }
      : unknown.has("size")
        ? { screen: "size", size: { mode: "unknown" } }
        : null,
    d.details.facade || d.details.countertop || d.details.hardware
      ? {
          screen: "materials",
          facade: d.details.facade ?? "unknown",
          countertop: d.details.countertop ?? "unknown",
          hardware: d.details.hardware ?? "unknown",
          color: d.details.color ?? "",
          extras: [],
          description: d.wishes,
        }
      : null,
  ];
  return steps.filter((s): s is StepFormInput => s !== null);
}

/** Метка «поля перенесены» в адресе первого шага (`?assisted=<метка>`): новая метка — шаг открывается заново. */
const ASSISTED = /^[a-z0-9]{1,16}$/;

export const parseAssisted = (raw: string | undefined): string | null => (raw && ASSISTED.test(raw) ? raw : null);

export const isPending = (status: VisualizationView["status"]) => status === "QUEUED" || status === "RUNNING";

export const pendingIds = (items: readonly VisualizationView[]) => items.filter((v) => isPending(v.status)).map((v) => v.id);

/** Обновлённая иллюстрация — на своё место, новая — в начало (список от новых к старым). */
export function mergeView(items: readonly VisualizationView[], next: VisualizationView): VisualizationView[] {
  return items.some((v) => v.id === next.id) ? items.map((v) => (v.id === next.id ? next : v)) : [next, ...items];
}

/** Тон статуса иллюстрации: не получилось — danger, остальное — neutral (accent — только деньги и завершённая сделка). */
export const STATUS_TONE: Record<VisualizationView["status"], "neutral" | "accent" | "danger"> = {
  QUEUED: "neutral",
  RUNNING: "neutral",
  DONE: "neutral",
  FAILED: "danger",
};
