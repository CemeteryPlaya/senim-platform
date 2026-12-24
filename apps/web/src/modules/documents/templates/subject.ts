import { z } from "zod";
import { COUNTERTOPS, FACADES, HARDWARE, STYLES } from "@/verticals/furniture";

/**
 * Параметры заказа из заявки: п. 1.2 договора и «Что заказано» на экранах — одни строки. `Request.details` — JSON, поэтому разбираем
 * мягко: неизвестные или пустые поля просто не попадают в договор (их уточняют на замере).
 */
const num = z.number().optional().catch(undefined);
const str = z.string().optional().catch(undefined);
const detailsSchema = z
  .object({ widthCm: num, heightCm: num, depthCm: num, facade: str, countertop: str, hardware: str, color: str })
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

export function subjectRows(request: SubjectRequest): SubjectRow[] {
  return [
    ...row("Тип мебели", request.furnitureType),
    ...row("Стиль", label(STYLES, request.style ?? undefined)),
    ...paramRows(parseDetails(request.details)),
    ...row("Пожелания", request.wishes.trim()),
  ];
}

/** Указаны ли размеры или материалы: строка «Тип мебели» есть почти всегда, и по пустому списку этого не узнать. */
export const hasSubjectParams = (details: unknown): boolean => paramRows(parseDetails(details)).length > 0;

/** Параметры для п. 1.2 договора: «Подпись: значение». */
export const subjectDetails = (request: SubjectRequest): string[] => subjectRows(request).map((r) => `${r.label}: ${r.value}`);
