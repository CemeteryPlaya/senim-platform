import { z } from "zod";
import { ru } from "@/i18n/ru";
import { COUNTERTOPS, FACADES, HARDWARE, STYLES } from "@/verticals/furniture";

/**
 * Параметры заказа из заявки: п. 1.2 договора и «Что заказано» на экранах — одни строки. `Request.details` — JSON, поэтому разбираем
 * мягко: неизвестные или пустые поля просто не попадают в договор (их уточняют на замере).
 *
 * Свои слова покупателя форма заявки пишет в `details` (`description`, `styleNote`), а `wishes` заполняли прежние заявки:
 * в договор идут все, иначе «две двери, одна зеркальная» не на что опереть. Контакты в них скрыты при сохранении заявки.
 */
const num = z.number().optional().catch(undefined);
const str = z.string().optional().catch(undefined);
const detailsSchema = z
  .object({
    widthCm: num,
    heightCm: num,
    depthCm: num,
    facade: str,
    countertop: str,
    hardware: str,
    color: str,
    extras: z.array(z.string()).optional().catch(undefined),
    description: str,
    styleNote: str,
  })
  .catch({});

const label = (catalog: Record<string, { name: string }>, key: string | undefined) => (key ? (catalog[key]?.name ?? key) : undefined);

export type SubjectRequest = { furnitureType: string | null; style: string | null; details: unknown; wishes: string };
export type SubjectRow = { label: string; value: string };

type Details = z.infer<typeof detailsSchema>;

/** Незаполненное поле строки не даёт. */
const row = (name: string, value: string | null | undefined): SubjectRow[] => (value ? [{ label: name, value }] : []);

/** Размеры и материалы — то, без чего не ясно, что изготовить. */
function paramRows(d: Details): SubjectRow[] {
  const size = [d.widthCm && `ширина ${d.widthCm} см`, d.heightCm && `высота ${d.heightCm} см`, d.depthCm && `глубина ${d.depthCm} см`].filter(Boolean);
  return [
    ...row("Размеры", size.join(", ")),
    ...row("Фасады", label(FACADES, d.facade)),
    ...row("Столешница", label(COUNTERTOPS, d.countertop)),
    ...row("Фурнитура", label(HARDWARE, d.hardware)),
    ...row("Цвет", d.color),
  ];
}

const parseDetails = (details: unknown): Details => detailsSchema.parse(details ?? {});

const EXTRAS: Record<string, string> = ru.requests.extras;
const words = (text: string | undefined): string => text?.trim() ?? "";

export function subjectRows(request: SubjectRequest): SubjectRow[] {
  const d = parseDetails(request.details);
  return [
    ...row("Тип мебели", request.furnitureType),
    ...row("Стиль", label(STYLES, request.style ?? undefined)),
    ...row(ru.requests.facts.styleNote, words(d.styleNote)),
    ...paramRows(d),
    ...row(ru.requests.facts.extras, (d.extras ?? []).map((key) => EXTRAS[key] ?? key).join(", ")),
    ...row(ru.requests.facts.description, words(d.description)),
    ...row("Пожелания", request.wishes.trim()),
  ];
}

/** Указаны ли размеры или материалы: строка «Тип мебели» есть почти всегда, и по пустому списку этого не узнать. */
export const hasSubjectParams = (details: unknown): boolean => paramRows(parseDetails(details)).length > 0;

/** Описал ли покупатель заказ своими словами: тогда «ничего не указано» — неправда, сверяться есть с чем. */
export const hasSubjectWords = (request: SubjectRequest): boolean => words(parseDetails(request.details).description) !== "" || request.wishes.trim() !== "";

/** Перенос строки и точка в конце своих слов в перечислении через «;» лишние. */
const inline = (value: string): string => value.replace(/\s*\n\s*/g, " ").replace(/\.+$/, "");

/** Параметры для п. 1.2 договора: «Подпись: значение». */
export const subjectDetails = (request: SubjectRequest): string[] => subjectRows(request).map((r) => `${r.label}: ${inline(r.value)}`);
