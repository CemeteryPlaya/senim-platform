import { strFromU8, unzipSync } from "fflate";

/**
 * Чтение файла xlsx в тестах: zip распаковывает `fflate`, XML разбирается регулярными выражениями (книга, связи, общие
 * строки, лист) — хватает для файлов Excel и write-excel-file. Значение ячейки — текст (общая или встроенная строка либо
 * `<v>`), пустые ячейки между заполненными — "".
 */

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#x") || name.startsWith("#X")) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name.startsWith("#")) return String.fromCodePoint(Number(name.slice(1)));
    return ENTITIES[name] ?? whole;
  });
}

function attrs(tag: string): Record<string, string> {
  return Object.fromEntries([...tag.matchAll(/([\w:]+)="([^"]*)"/g)].map(([, k, v]) => [k, unescapeXml(v)]));
}

/** Текст элемента со строкой: все `<t>` (в том числе куски форматированного текста) подряд. */
function textOf(xml: string): string {
  return [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(([, t]) => unescapeXml(t)).join("");
}

/** «B12» → номер столбца с нуля (1). */
function columnOf(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  return [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

export type XlsxBook = {
  /** Файлы архива: путь → текст. */
  files: Record<string, string>;
  /** Имена листов по порядку, как в книге (без обрезки пробелов). */
  sheets: string[];
  /** XML листа по имени. */
  sheetXml: (name: string) => string;
  /** Строки листа по имени: значения ячеек текстом. */
  rows: (name: string) => string[][];
};

export function readXlsx(bytes: Uint8Array): XlsxBook {
  const zip = unzipSync(bytes);
  const files = Object.fromEntries(Object.entries(zip).map(([path, data]) => [path, strFromU8(data)]));
  const book = files["xl/workbook.xml"] ?? "";
  const sheetTags = [...book.matchAll(/<sheet\b[^>]*>/g)].map(([tag]) => attrs(tag));
  const rels = [...(files["xl/_rels/workbook.xml.rels"] ?? "").matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => attrs(tag));
  const shared = [...(files["xl/sharedStrings.xml"] ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, si]) => textOf(si));

  const sheetXml = (name: string): string => {
    const sheet = sheetTags.find((s) => s.name === name);
    if (!sheet) throw new Error(`в книге нет листа «${name}»`);
    const rel = rels.find((r) => r.Id === sheet["r:id"]);
    if (!rel) throw new Error(`у листа «${name}» нет связи`);
    const path = rel.Target.startsWith("/") ? rel.Target.slice(1) : `xl/${rel.Target}`;
    const xml = files[path];
    if (xml === undefined) throw new Error(`нет файла листа ${path}`);
    return xml;
  };

  const rows = (name: string): string[][] => {
    const out: string[][] = [];
    for (const [, rowAttrs, body] of sheetXml(name).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const index = Number(attrs(rowAttrs).r) - 1;
      const row: string[] = [];
      for (const [, cellAttrs, inner = ""] of (body ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = attrs(cellAttrs);
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        const value = a.t === "s" ? (shared[Number(v)] ?? "") : a.t === "inlineStr" ? textOf(inner) : unescapeXml(v ?? "");
        const col = columnOf(a.r ?? "");
        while (row.length < col) row.push("");
        row[col] = value;
      }
      out[index] = row;
    }
    return Array.from(out, (row) => row ?? []);
  };

  return { files, sheets: sheetTags.map((s) => s.name), sheetXml, rows };
}
