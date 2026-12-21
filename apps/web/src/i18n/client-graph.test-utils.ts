// Только для сторожа client-imports.test.ts: обход графа импортов от клиентских файлов.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** Расширения и «бочки», которые пробует резолвер (как TypeScript с moduleResolution bundler). */
const SUFFIXES = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

/** Убирает комментарии, не трогая строки: «https://…» в строке не начинает комментарий. */
export function stripComments(source: string): string {
  const token = /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
  return source.replace(token, (match, literal: string | undefined) => (literal !== undefined ? literal : match.startsWith("/*") ? " " : ""));
}

/** Первая значимая строка файла — директива (`use client` / `use server`). */
export function directiveOf(source: string): "client" | "server" | null {
  const head = stripComments(source).trimStart();
  const found = /^(["'])use (client|server)\1/.exec(head);
  return found ? (found[2] as "client" | "server") : null;
}

/**
 * Значимые импорты файла: `import … from`, `import "x"`, `export … from`, `export * from`, `import("x")`.
 * `import type …` и `export type …` стираются при сборке, поэтому рёбер не дают;
 * `import { type A, B }` ребро даёт (B остаётся).
 */
export function importsOf(source: string): string[] {
  const code = stripComments(source);
  const statement = /\b(?:import|export)\s+(type\s+)?(?:[^'";]*?\bfrom\s*)?(["'])([^"'\n]+)\2|\bimport\s*\(\s*(["'])([^"'\n]+)\4\s*\)/g;
  const found: string[] = [];
  for (let m = statement.exec(code); m; m = statement.exec(code)) {
    if (m[1]) continue;
    found.push(m[3] ?? m[5]);
  }
  return found;
}

export function resolveImport(srcDir: string, from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(srcDir, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null; // пакеты не обходим
  for (const suffix of SUFFIXES) {
    const candidate = path.normalize(base + suffix);
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function isTestFile(file: string, srcDir: string): boolean {
  const rel = path.relative(srcDir, file).split(path.sep);
  return /\.test(-utils)?\.tsx?$/.test(file) || rel.includes("test");
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

export interface GraphResult {
  /** Клиентские корни. */
  roots: string[];
  /** Файлы, которые сами импортируют запрещённую цель значением и достижимы из клиента. */
  violators: string[];
  /** Цепочка от ближайшего корня до нарушителя (включая его). */
  chainTo: (file: string) => string[];
  /** Какую запрещённую цель импортирует нарушитель (первую найденную). */
  targetOf: (file: string) => string | undefined;
}

/**
 * Идёт от каждого файла с `use client` по рёбрам импорта. Файлы `use server` — граница: в них не входим
 * (в браузер уходит ссылка на действие, а не код). Цели `forbidden` — листья: в них тоже не входим.
 */
export function walkClientGraph(srcDir: string, forbidden: readonly string[]): GraphResult {
  const cache = new Map<string, { directive: ReturnType<typeof directiveOf>; deps: string[] }>();
  const info = (file: string) => {
    let cached = cache.get(file);
    if (!cached) {
      const source = readFileSync(file, "utf8");
      const deps = importsOf(source)
        .map((spec) => resolveImport(srcDir, file, spec))
        .filter((dep): dep is string => dep !== null);
      cached = { directive: directiveOf(source), deps };
      cache.set(file, cached);
    }
    return cached;
  };

  const roots = sourceFiles(srcDir)
    .filter((file) => !isTestFile(file, srcDir) && info(file).directive === "client")
    .sort();
  const parent = new Map<string, string | null>();
  const queue: string[] = [];
  for (const root of roots) {
    parent.set(root, null);
    queue.push(root);
  }
  const violators = new Set<string>();
  const reached = new Map<string, string>();
  for (let i = 0; i < queue.length; i++) {
    const file = queue[i];
    for (const dep of info(file).deps) {
      if (forbidden.includes(dep)) {
        violators.add(file);
        if (!reached.has(file)) reached.set(file, dep);
        continue;
      }
      if (parent.has(dep) || info(dep).directive === "server") continue;
      parent.set(dep, file);
      queue.push(dep);
    }
  }

  const chainTo = (file: string): string[] => {
    const chain: string[] = [];
    for (let cur: string | null | undefined = file; cur; cur = parent.get(cur)) chain.unshift(cur);
    return chain;
  };
  return { roots, violators: [...violators].sort(), chainTo, targetOf: (file) => reached.get(file) };
}
