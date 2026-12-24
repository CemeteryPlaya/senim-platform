/**
 * Сторожа цельности нового интерфейса (v2): статические проверки текста исходников в `src/kit/**` и
 * `src/app/(app)/**`. Старого интерфейса (v1) больше нет (этап 6); правило 4 сверяет, что он не вернулся.
 *
 * У каждого правила — функция-детектор (текст → найденные места), самопроверка (нарушение ловится, чистая строка нет)
 * и обход дерева. Сообщение об ошибке называет файл и строку.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";

// ---------------------------------------------------------------------------------------------------------------------
// Обход дерева
// ---------------------------------------------------------------------------------------------------------------------

const SRC = fileURLToPath(new URL("../", import.meta.url));

type SourceFile = { rel: string; ext: ".ts" | ".tsx"; text: string };

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
}

/** Файлы v2: .ts/.tsx из kit и (app), кроме тестов (с `withTests` — вместе с ними) и `tokens.ts` (единственный дом hex-значений). */
function collect(roots: string[], withTests = false): SourceFile[] {
  const all: string[] = [];
  for (const root of roots) {
    const full = path.join(SRC, root);
    if (statSync(full).isDirectory()) walk(full, all);
    else all.push(full);
  }
  return all
    .filter((f) => /\.tsx?$/.test(f))
    .filter((f) => withTests || !/\.test\.tsx?$/.test(f))
    .filter((f) => path.basename(f) !== "tokens.ts")
    .sort()
    .map((f) => ({
      rel: path.relative(path.join(SRC, ".."), f).split(path.sep).join("/"),
      ext: f.endsWith(".tsx") ? (".tsx" as const) : (".ts" as const),
      text: readFileSync(f, "utf8"),
    }));
}

const KIT_AND_APP = collect(["kit", "app/(app)"]);
const APP_ONLY = collect(["app/(app)"]);
const KIT_ONLY = collect(["kit"]);
/** Весь src, кроме kit (для правила 10): модули, платформа и экраны. */
const OUTSIDE_KIT = collect(readdirSync(SRC).filter((name) => name !== "kit"));
/** То же вместе с тестами (правило 11: тесты тоже берут kit из `@/kit`, кроме test-utils). */
const OUTSIDE_KIT_WITH_TESTS = collect(
  readdirSync(SRC).filter((name) => name !== "kit"),
  true,
);

// ---------------------------------------------------------------------------------------------------------------------
// Разбор текста
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Заменяет комментарии (строчные, блочные, JSX-комментарии) пробелами, сохраняя переводы строк, чтобы номера строк
 * не съехали. Строки в кавычках и шаблонные строки не трогает. Одиночные и двойные кавычки не переходят через конец
 * строки: апостроф в тексте JSX не должен «съесть» остальной файл.
 */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let mode: "code" | "line" | "block" | "'" | '"' | "`" = "code";
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (mode === "code") {
      if (c === "/" && n === "/") {
        mode = "line";
        out += "  ";
        i += 2;
      } else if (c === "/" && n === "*") {
        mode = "block";
        out += "  ";
        i += 2;
      } else {
        if (c === "'" || c === '"' || c === "`") mode = c;
        out += c;
        i += 1;
      }
    } else if (mode === "line") {
      if (c === "\n") {
        mode = "code";
        out += c;
      } else out += " ";
      i += 1;
    } else if (mode === "block") {
      if (c === "*" && n === "/") {
        mode = "code";
        out += "  ";
        i += 2;
      } else {
        out += c === "\n" ? "\n" : " ";
        i += 1;
      }
    } else {
      // внутри строки
      if (c === "\\") {
        out += c + (n ?? "");
        i += 2;
        continue;
      }
      if (c === mode || (c === "\n" && mode !== "`")) mode = "code";
      out += c;
      i += 1;
    }
  }
  return out;
}

type Hit = { line: number; text: string };

/** Находит все совпадения регулярного выражения построчно; `text` — найденный фрагмент. */
function matchLines(src: string, re: RegExp): Hit[] {
  const hits: Hit[] = [];
  const rows = src.split("\n");
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  for (let idx = 0; idx < rows.length; idx += 1) {
    for (const m of rows[idx].matchAll(new RegExp(re.source, flags))) {
      hits.push({ line: idx + 1, text: m[0].trim() });
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------------------------------------------------
// Детекторы (на вход — текст файла; комментарии вырезаются внутри)
// ---------------------------------------------------------------------------------------------------------------------

/** 1. Вес шрифта не выше 600: классы font-bold/extrabold/black и `fontWeight: 700|800|900|"bold"|"bolder"` в стиле. */
export function findHeavyFont(src: string): Hit[] {
  const code = stripComments(src);
  return [
    ...matchLines(code, /(?<![\w-])font-(?:bold|extrabold|black)(?![\w-])/),
    ...matchLines(code, /\bfontWeight\s*:\s*(?:[789]00\b|["'`](?:bold|bolder|[789]00)["'`])/),
  ].sort((a, b) => a.line - b.line);
}

/** 2. Сырые цвета: hex (#rgb, #rgba, #rrggbb, #rrggbbaa) и rgb()/hsl()/oklch(). Якоря `href="#abc"`, `href: "#abc"` и `url(#abc)` — не цвет. */
export function findRawColor(src: string): Hit[] {
  const code = stripComments(src).replace(/(?:href\s*[=:]\s*\{?\s*["'`]#|url\(\s*["']?#)\w*/g, (m) => " ".repeat(m.length));
  return [
    ...matchLines(code, /(?<![\w&#])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/),
    ...matchLines(code, /(?<![\w-])(?:rgba?|hsla?|oklch)\(/),
  ].sort((a, b) => a.line - b.line);
}

/**
 * 3. Произвольные значения Tailwind: класс вида `<имя>-[...]` (text-[15px], rounded-[10px], bg-[#fff], shadow-[0_1px_2px],
 * scale-[.97] и любой другой). Произвольный вариант `data-[state=open]:…` (после скобок идёт «:») — не значение, разрешён.
 * Индексация `items[0]` и вычитание `a - [1]` не совпадают: перед «-[» должно стоять слово без пробела,
 * а само слово — начинаться после пробела, кавычки или двоеточия варианта.
 */
export function findArbitraryValue(src: string): Hit[] {
  const code = stripComments(src);
  return [
    ...matchLines(code, /(?<=^|[\s"'`:!(])-?[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\[[^\]\s]+\](?!:)/),
    // Сокращённая форма Tailwind 4: `max-w-(--x)`, `text-(--x)`, `bg-(color:--x)`. Разрешены только переменные
    // времени выполнения библиотек окон — `--radix-*` и `--vaul-*` (их значения считает библиотека, токена нет).
    ...matchLines(code, /(?<=^|[\s"'`:!])-?[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\((?![a-z-]*:?--(?:radix|vaul)-)[^)\s]*--[^)\s]*\)(?!:)/),
  ].sort((a, b) => a.line - b.line);
}

/** 5. Сырые интерактивные теги вместо компонентов `@/kit`. */
export function findRawControl(src: string): Hit[] {
  return matchLines(stripComments(src), /<(?:button|input|select|textarea)(?![\w-])/);
}

/** Системный выбор даты и списка (правило 20): `type="date"`, `type="datetime-local"`, `<datalist>`, `<select>`. */
export function findNativePicker(src: string): Hit[] {
  return matchLines(stripComments(src), /\btype\s*[=:]\s*\{?\s*["'`](?:date|datetime-local)["'`]|<(?:datalist|select)(?![\w-])/);
}

/** Строки, где `push` / `replace` / `prefetch` берутся из `useRouter()` деструктуризацией (однострочной или многострочной). */
function destructuredRouterPush(code: string): Hit[] {
  const hits: Hit[] = [];
  // Тело деструктуризации — с одним уровнем вложенных `{…}` (значение по умолчанию, вложенный шаблон), `...rest` тоже.
  for (const m of code.matchAll(/\{(?:[^{}]|\{[^{}]*\})*\}\s*=\s*useRouter\s*\(/g)) {
    if (!/\b(?:push|replace|prefetch)\b/.test(m[0])) continue;
    const line = code.slice(0, m.index).split("\n").length;
    hits.push({ line, text: m[0].replace(/\s+/g, " ").trim() });
  }
  return hits;
}

/**
 * 6. Адрес-литерал вместо to(): `href="/…"`, `href={"/…"}`, `` href={`/…`} ``, ветка условия
 * `href={c ? "/a" : "/b"}` (также `??`, `||`), ключ объекта `href: "/…"`, вызовы `redirect("/…")`,
 * `permanentRedirect("/…")`, а также `router.push|replace|prefetch("/…")` и `router?.push(…)`, деструктуризация
 * `const { push } = useRouter()` и объектная форма `href={{ pathname: "/…" }}`. Вызовы без приёмника `router`
 * (`url.replace("/old", "")`, `arr.push("/x")`) — обычный код; выражение в `href={…}`, начинающееся с `to(`,
 * пропускается целиком. Разрешены `to(...)`, `#…`, `mailto:`, `tel:`, `https://`.
 */
export function findHardcodedHref(src: string): Hit[] {
  const code = stripComments(src);
  return [
    ...matchLines(code, /\bhref\s*=\s*(?:\{\s*)?["'`]\//),
    ...matchLines(code, /\bhref\s*=\s*\{(?!\s*to\()[^}\n]*(?:\?\??|:|\|\|)\s*["'`]\//),
    ...matchLines(code, /\bhref\s*:\s*["'`]\//),
    ...matchLines(code, /\b(?:redirect|permanentRedirect)\s*\(\s*["'`]\//),
    ...matchLines(code, /\brouter\s*\??\.\s*(?:push|replace|prefetch)\s*\(\s*["'`]\//),
    // Обход приёмника: `const { push } = useRouter()` (в том числе в несколько строк) — дальше `push("/…")` не
    // отличить от обычного вызова. Деструктуризация запрещена целиком: пишите `router.push(to("/…"))`.
    ...destructuredRouterPush(code),
    // Объектная форма адреса: `href={{ pathname: "/…" }}`.
    ...matchLines(code, /\bpathname\s*:\s*["'`]\//),
  ]
    .sort((a, b) => a.line - b.line)
    // Одна запись на строку: `href={{ pathname: "/x" }}` ловят сразу два шаблона.
    .filter((hit, i, all) => i === 0 || hit.line !== all[i - 1].line);
}

/**
 * 12. Отрицательные поля в экранах: `-ml-6`, `-mx-4`, `mobile:-mt-2`, `-m-1`. Компонент, которому «не хватает» выноса за
 * поле, получает его в kit (`TextLink`, `Chips`, `Columns`), а не уродливым обходом в разметке экрана. Сдвиги
 * (`-translate-x-…`) и прочие отрицательные значения — не поля.
 */
export function findNegativeMargin(src: string): Hit[] {
  return matchLines(stripComments(src), /(?<=^|[\s"'`:!(])-m[xytrblse]?-(?:\d|px(?![\w-])|\[|\()/);
}

/** 7. Кириллица вне комментариев (строки, текст JSX, имена). Комментарии по-русски разрешены. */
export function findCyrillic(src: string): Hit[] {
  return matchLines(stripComments(src), /[Ѐ-ӿ]+/);
}

/**
 * 9. Адаптивность по ширине окна вместо версии устройства: варианты Tailwind `sm:`, `md:`, `lg:`, `xl:`, `2xl:`
 * (и `max-*:`, `min-*:`, `min-[600px]:`), контейнерные запросы Tailwind 4 (`@md:`, `@max-md:`, `@[600px]:`,
 * `@min-[…]:`), а в коде — `@media (…width…)`, `matchMedia(…width…)` / `useMediaQuery(…width…)` с любой записью
 * условия (в том числе `(600px <= width)`) и чтение `innerWidth` / `outerWidth` / `clientWidth` / `screen.width`. Версии различают только `desktop:` и
 * `mobile:` (data-device на <html>). Вариант — это префикс, за которым сразу идёт класс: ключ объекта `sm: "…"` (с
 * пробелом после двоеточия), `size="sm"` и `text-sm` — не варианты.
 */
export function findWidthVariant(src: string): Hit[] {
  const code = stripComments(src);
  const variantEnd = String.raw`(?=:[\w!@[-])`;
  const start = String.raw`(?<=^|[\s"'\`:!(])`;
  return [
    ...matchLines(code, new RegExp(`${start}(?:(?:max|min)-)?(?:sm|md|lg|xl|[2-7]xl)${variantEnd}`)),
    ...matchLines(code, new RegExp(String.raw`${start}(?:max|min)-\[[^\]\s]+\]${variantEnd}`)),
    // Контейнерные запросы: @md:, @max-md:, @min-[600px]:, @[600px]:, @md/name:.
    ...matchLines(
      code,
      new RegExp(String.raw`${start}@(?:(?:max|min)-)?(?:[a-z0-9]+|\[[^\]\s]+\])(?:\/[\w-]+)?${variantEnd}`),
    ),
    ...matchLines(code, /(?:@media|(?:matchMedia|useMediaQuery)\s*\(\s*["'`])[^{"'`\n]*\bwidth\b/),
    ...matchLines(code, /\b(?:innerWidth|outerWidth|clientWidth)\b/),
    ...matchLines(code, /\bscreen\s*\.\s*(?:avail)?[wW]idth\b/),
  ].sort((a, b) => a.line - b.line);
}

/**
 * 10. Внутренний модуль kit снаружи: `button-styles` (там `lookClasses` без запрета `primary` + `sm`) импортируют только
 * файлы `src/kit`; остальной код берёт кнопки из `@/kit` (правило 11), где тип держит запрет.
 */
export function findKitInternalImport(src: string): Hit[] {
  return matchLines(stripComments(src), /["'`](?:@\/kit\/|(?:\.{1,2}\/)+(?:[^"'`]*\/)?kit\/)button-styles["'`]/);
}

/**
 * Модули kit, которых нет в `@/kit` намеренно: `theme` (cookies() из next/headers — только сервер), `fonts`
 * (next/font) и `tokens` (значения цветов для метаданных). В общем входе они притянули бы серверный код в клиентские
 * компоненты, импортирующие `@/kit`.
 * Слой подсказок `Guide`, `Intro`, `Milestone` (спека 2026-12-15, §4.3) грузится лениво из `_guides/runtime.tsx` (и
 * показывается на `/ui-kit`): в общем входе `@/kit` он попал бы в общий чанк каждой страницы.
 */
const KIT_DIRECT_MODULES = ["theme", "fonts", "tokens", "Guide", "Intro", "Milestone"];

/**
 * 11. Код вне `src/kit` берёт kit только из `@/kit` (не `@/kit/Button`, не `../kit/cn`): внутреннее устройство kit
 * меняется, не трогая экраны. Исключения — KIT_DIRECT_MODULES, а в тестах ещё `@/kit/test-utils`.
 */
export function findKitDeepImport(src: string, isTest = false): Hit[] {
  const allowed = isTest ? [...KIT_DIRECT_MODULES, "test-utils"] : KIT_DIRECT_MODULES;
  return matchLines(stripComments(src), /["'`](?:@\/kit\/|(?:\.{1,2}\/)+(?:[^"'`]*\/)?kit\/)[^"'`]+["'`]/).filter((hit) => {
    const name = /kit\/([^"'`]+)["'`]$/.exec(hit.text)?.[1] ?? "";
    return !allowed.includes(name);
  });
}

/** 8. Слова «демо», «комисси…», «эскроу» в текстах: значения строк дерева (и результаты функций), без учёта регистра. */
export function findDemoWord(tree: unknown, trail = "ru.app"): string[] {
  const found: string[] = [];
  if (typeof tree === "string") {
    if (/демо|комисси|эскроу/i.test(tree)) found.push(`${trail}: «${tree}»`);
  } else if (typeof tree === "function") {
    for (const arg of [0, 1, 2, 5, 11, 21]) {
      let result: unknown;
      try {
        result = (tree as (n: number) => unknown)(arg);
      } catch {
        continue;
      }
      found.push(...findDemoWord(result, `${trail}(${arg})`));
    }
  } else if (tree !== null && typeof tree === "object") {
    for (const [key, value] of Object.entries(tree)) found.push(...findDemoWord(value, `${trail}.${key}`));
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------
// Обход и сообщения
// ---------------------------------------------------------------------------------------------------------------------

function scan(files: SourceFile[], detect: (src: string) => Hit[], skip: string[] = []): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (skip.some((s) => f.rel.endsWith(s))) continue;
    for (const h of detect(f.text)) out.push(`${f.rel}:${h.line}  ${h.text}`);
  }
  return out;
}

function expectClean(rule: string, violations: string[]): void {
  expect(violations, rule).toEqual([]);
}

// ---------------------------------------------------------------------------------------------------------------------

describe("сторожа нового интерфейса: основа", () => {
  it("обход находит файлы kit и (app)", () => {
    expect(KIT_AND_APP.length).toBeGreaterThan(5);
    expect(APP_ONLY.some((f) => f.ext === ".tsx")).toBe(true);
    expect(APP_ONLY.some((f) => f.rel.endsWith("layout.tsx"))).toBe(true);
    expect(KIT_ONLY.some((f) => f.rel.endsWith("cn.ts"))).toBe(true);
    expect(KIT_AND_APP.some((f) => f.rel.endsWith("tokens.ts"))).toBe(false);
    expect(KIT_AND_APP.some((f) => /\.test\./.test(f.rel))).toBe(false);
    expect(OUTSIDE_KIT.some((f) => f.rel.startsWith("src/app/(app)/"))).toBe(true);
    expect(OUTSIDE_KIT.some((f) => f.rel === "src/proxy.ts")).toBe(true);
    expect(OUTSIDE_KIT.some((f) => f.rel.startsWith("src/kit/"))).toBe(false);
  });

  it("вырезание комментариев сохраняет номера строк и не трогает строки", () => {
    const src = 'a // x\n/* b\nc */ d\n{/* e */}\n"// не комментарий"';
    const out = stripComments(src);
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
    expect(out).toContain("// не комментарий");
    expect(out).not.toMatch(/[xbce]\s*\*?\//);
    expect(out.split("\n")[2]).toContain("d");
  });

  it("https:// в строке сохраняется, в тексте JSX считается началом комментария (известное ограничение)", () => {
    const inString = stripComments('const u = "https://example.kz/Привет";');
    expect(inString).toContain("https://example.kz");
    expect(findCyrillic('const u = "https://example.kz/Привет";')).toHaveLength(1);
    // Текст JSX не размечается: «//» в нём режет остаток строки, число строк не меняется.
    const inJsx = stripComments("<a>https://example.kz</a>\n<b>x</b>");
    expect(inJsx.split("\n")).toHaveLength(2);
    expect(inJsx).not.toContain("</a>");
    expect(inJsx).toContain("<b>x</b>");
  });
});

describe("правило 1: вес шрифта не выше 600", () => {
  it("самопроверка", () => {
    expect(findHeavyFont('className="font-bold"')).toHaveLength(1);
    expect(findHeavyFont('className="text-body font-extrabold"')).toHaveLength(1);
    expect(findHeavyFont('className="font-black"')).toHaveLength(1);
    expect(findHeavyFont('className="font-semibold"')).toHaveLength(0);
    expect(findHeavyFont('className="font-medium"')).toHaveLength(0);
    expect(findHeavyFont("// font-bold нельзя")).toHaveLength(0);
    expect(findHeavyFont("style={{ fontWeight: 700 }}")).toHaveLength(1);
    expect(findHeavyFont("{ fontWeight: 900 }")).toHaveLength(1);
    expect(findHeavyFont('{ fontWeight: "bold" }')).toHaveLength(1);
    expect(findHeavyFont("{ fontWeight: 'bolder' }")).toHaveLength(1);
    expect(findHeavyFont('{ fontWeight: "800" }')).toHaveLength(1);
    expect(findHeavyFont("{ fontWeight: 600 }")).toHaveLength(0);
    expect(findHeavyFont('{ fontWeight: "normal" }')).toHaveLength(0);
  });
  it("в коде v2 нет font-bold, font-extrabold, font-black и fontWeight выше 600", () => {
    expectClean("Правило 1: вес шрифта не выше 600 (font-semibold).", scan(KIT_AND_APP, findHeavyFont));
  });
});

describe("правило 2: нет сырых цветов", () => {
  it("самопроверка", () => {
    expect(findRawColor('const c = "#fff"')).toHaveLength(1);
    expect(findRawColor('style={{ color: "#1a2b3c" }}')).toHaveLength(1);
    expect(findRawColor('"#1a2b3c4d"')).toHaveLength(1);
    expect(findRawColor('"#abcd"')).toHaveLength(1);
    expect(findRawColor('"rgb(0 0 0)"')).toHaveLength(1);
    expect(findRawColor('"rgba(0,0,0,.5)"')).toHaveLength(1);
    expect(findRawColor('"hsl(10 20% 30%)"')).toHaveLength(1);
    expect(findRawColor('<a href="#main">')).toHaveLength(0);
    expect(findRawColor('<a href="#add">')).toHaveLength(0);
    expect(findRawColor('"bg-surface text-ink"')).toHaveLength(0);
    expect(findRawColor('"&#8212;"')).toHaveLength(0);
    expect(findRawColor("// цвет #fff в комментарии")).toHaveLength(0);
    expect(findRawColor('"var(--color-canvas)"')).toHaveLength(0);
    expect(findRawColor('const n = { href: "#add" };')).toHaveLength(0);
    expect(findRawColor('<path fill="url(#fade)" />')).toHaveLength(0);
    expect(findRawColor('const s = { color: "#fff" };')).toHaveLength(1);
  });
  it("в .ts и .tsx нет hex, rgb() и hsl() (кроме tokens.ts)", () => {
    expectClean(
      "Правило 2: цвета только из токенов (tokens.css / классы токенов).",
      scan(KIT_AND_APP, findRawColor),
    );
  });
});

describe("правило 3: нет произвольных значений Tailwind", () => {
  it("самопроверка", () => {
    const bad = [
      "text-[15px]",
      "rounded-[10px]",
      "bg-[#fff]",
      "border-[#000]",
      "shadow-[0_1px_2px]",
      "scale-[.97]",
      "md:w-[calc(100%-2rem)]",
    ];
    for (const cls of bad) expect(findArbitraryValue(`className="flex ${cls}"`), cls).toHaveLength(1);
    expect(findArbitraryValue('className="text-body rounded-card"')).toHaveLength(0);
    expect(findArbitraryValue("const a = items[0];")).toHaveLength(0);
    expect(findArbitraryValue("const b = arr[i] - [1].length;")).toHaveLength(0);
    expect(findArbitraryValue("const c = arr.length-[1];")).toHaveLength(0);
    expect(findArbitraryValue('className="data-[state=open]:bg-surface"')).toHaveLength(0);
    expect(findArbitraryValue("// text-[15px] в комментарии")).toHaveLength(0);
    // отрицательные утилиты и значения с кавычками
    for (const cls of ["-mt-[3px]", "md:-translate-x-[2px]", "font-['Inter']", "bg-[url('/x.png')]"]) {
      expect(findArbitraryValue(`className="flex ${cls}"`), cls).toHaveLength(1);
    }
    expect(findArbitraryValue('className="-mt-4 md:-translate-x-2 font-sans"')).toHaveLength(0);
    // сокращённая форма Tailwind 4 с переменной: ловится, кроме переменных Radix и vaul
    for (const cls of ["max-w-(--x)", "text-(--x)", "md:bg-(--brand)", "bg-(color:--x)", "-mt-(--gap)"]) {
      expect(findArbitraryValue(`className="flex ${cls}"`), cls).toHaveLength(1);
    }
    for (const cls of [
      "origin-(--radix-popover-content-transform-origin)",
      "max-w-(--radix-popover-content-available-width)",
      "h-(--vaul-drawer-height)",
    ]) {
      expect(findArbitraryValue(`className="flex ${cls}"`), cls).toHaveLength(0);
    }
    expect(findArbitraryValue("const n = f(--i);")).toHaveLength(0);
    expect(findArbitraryValue("const s = use-(x);")).toHaveLength(0);
  });
  it("в .ts и .tsx нет text-[…], rounded-[…], bg-[…], scale-[…] и других произвольных значений", () => {
    expectClean(
      "Правило 3: размеры, радиусы, цвета и тени — только токены.",
      scan(KIT_AND_APP, findArbitraryValue),
    );
  });
});

describe("правило 4: старого интерфейса нет (этап 6)", () => {
  it("в src/app одна группа маршрутов — (app), папки src/ui нет", () => {
    const groups = readdirSync(path.join(SRC, "app")).filter((name) => /^\(.+\)$/.test(name));
    expect(groups).toEqual(["(app)"]);
    expect(readdirSync(SRC)).not.toContain("ui");
  });
});

describe("правило 5: в экранах нет сырых элементов управления", () => {
  it("самопроверка", () => {
    expect(findRawControl("<button onClick={f}>")).toHaveLength(1);
    expect(findRawControl("<input type='text' />")).toHaveLength(1);
    expect(findRawControl("<select>")).toHaveLength(1);
    expect(findRawControl("<textarea />")).toHaveLength(1);
    expect(findRawControl("<Button onClick={f}>")).toHaveLength(0);
    expect(findRawControl("<Input />")).toHaveLength(0);
    expect(findRawControl("<buttons-group>")).toHaveLength(0);
    expect(findRawControl("{/* <button> только в kit */}")).toHaveLength(0);
  });
  it("в src/app/(app) нет <button>, <input>, <select>, <textarea>", () => {
    expectClean("Правило 5: в экранах — только компоненты из @/kit.", scan(APP_ONLY, findRawControl));
  });
});

describe("правило 6: адреса строятся через to()", () => {
  it("самопроверка", () => {
    expect(findHardcodedHref('<Link href="/deals">')).toHaveLength(1);
    expect(findHardcodedHref("<Link href='/deals'>")).toHaveLength(1);
    expect(findHardcodedHref('<Link href={"/deals"}>')).toHaveLength(1);
    expect(findHardcodedHref("<Link href={'/deals'}>")).toHaveLength(1);
    expect(findHardcodedHref("<Link href={`/deals/${id}`}>")).toHaveLength(1);
    expect(findHardcodedHref('<Link href = "/deals">')).toHaveLength(1);
    expect(findHardcodedHref('<Link href={to("/deals")}>')).toHaveLength(0);
    expect(findHardcodedHref('<a href="#main">')).toHaveLength(0);
    expect(findHardcodedHref('<a href="mailto:a@b.kz">')).toHaveLength(0);
    expect(findHardcodedHref('<a href="tel:+77000000000">')).toHaveLength(0);
    expect(findHardcodedHref('<a href="https://example.kz">')).toHaveLength(0);
    expect(findHardcodedHref("<a href={href}>")).toHaveLength(0);
    // ключ объекта, вызовы навигации, условия
    expect(findHardcodedHref('const nav = [{ label: l.deals, href: "/deals" }];')).toHaveLength(1);
    expect(findHardcodedHref("const nav = { href: '/deals' };")).toHaveLength(1);
    expect(findHardcodedHref("const nav = { href: `/deals/${id}` };")).toHaveLength(1);
    expect(findHardcodedHref('redirect("/login");')).toHaveLength(1);
    expect(findHardcodedHref("redirect('/');")).toHaveLength(1);
    expect(findHardcodedHref("permanentRedirect(`/deals`);")).toHaveLength(1);
    expect(findHardcodedHref('router.push("/deals");')).toHaveLength(1);
    expect(findHardcodedHref("router.replace('/deals/1');")).toHaveLength(1);
    expect(findHardcodedHref('router.prefetch("/deals");')).toHaveLength(1);
    expect(findHardcodedHref('<Link href={ok ? "/a" : "/b"}>')).toHaveLength(1);
    expect(findHardcodedHref('<Link href={ok ? to("/a") : "/b"}>')).toHaveLength(1);
    expect(findHardcodedHref('<Link href={x ?? "/a"}>')).toHaveLength(1);
    expect(findHardcodedHref('const nav = { href: to("/deals") };')).toHaveLength(0);
    expect(findHardcodedHref('const nav = { href: "https://example.kz" };')).toHaveLength(0);
    expect(findHardcodedHref('redirect(to("/login"));')).toHaveLength(0);
    expect(findHardcodedHref('router.push(to("/deals"));')).toHaveLength(0);
    // router?.push, деструктуризация push из useRouter(), href-объект с pathname
    expect(findHardcodedHref('router?.push("/deals");')).toHaveLength(1);
    expect(findHardcodedHref("router?.replace('/deals');")).toHaveLength(1);
    expect(findHardcodedHref('router?.push(to("/deals"));')).toHaveLength(0);
    expect(findHardcodedHref("const { push } = useRouter();")).toHaveLength(1);
    expect(findHardcodedHref("const { replace, refresh } = useRouter();")).toHaveLength(1);
    expect(findHardcodedHref("const { refresh } = useRouter();")).toHaveLength(0);
    expect(findHardcodedHref("const {\n  push,\n  refresh,\n} = useRouter();")).toHaveLength(1);
    expect(findHardcodedHref("const {\n  refresh,\n} = useRouter();")).toHaveLength(0);
    // значение по умолчанию, остаток, вложенные скобки
    expect(findHardcodedHref("const { push = go, ...rest } = useRouter();")).toHaveLength(1);
    expect(findHardcodedHref("const { refresh, ...rest } = useRouter();")).toHaveLength(0);
    expect(findHardcodedHref("const { refresh = { a: 1 }.a, push } = useRouter();")).toHaveLength(1);
    expect(findHardcodedHref("const { push: go } = useRouter();")).toHaveLength(1);
    // известное ограничение: вложенность глубже одного уровня не разбирается (на деле не встречается)
    expect(findHardcodedHref("const { a = { b: { c: 1 } }, push } = useRouter();")).toHaveLength(0);
    expect(findHardcodedHref("const router = useRouter();")).toHaveLength(0);
    expect(findHardcodedHref('<Link href={{ pathname: "/deals" }}>')).toHaveLength(1);
    expect(findHardcodedHref("<Link href={{pathname: `/deals/${id}`, query: {}}}>")).toHaveLength(1);
    expect(findHardcodedHref('<Link href={{ pathname: to("/deals") }}>')).toHaveLength(0);
    expect(findHardcodedHref('const s = path.replace("/", "-");')).toHaveLength(0);
    expect(findHardcodedHref('const u = url.replace("/old", "");')).toHaveLength(0);
    expect(findHardcodedHref('const u = pathname.replace("/api/", "");')).toHaveLength(0);
    expect(findHardcodedHref('arr.push("/x");')).toHaveLength(0);
    expect(findHardcodedHref('if (path.startsWith("/")) {}')).toHaveLength(0);
    expect(findHardcodedHref('<Link href={to(c ? "/a" : "/b")}>')).toHaveLength(0);
    expect(findHardcodedHref('<Link href={to("/a", { q: "/x" })}>')).toHaveLength(0);
    expect(findHardcodedHref('redirect("/x"); // redirect("/y")')).toHaveLength(1);
  });
  it("в src/app/(app) (.ts и .tsx) нет адресов-литералов", () => {
    expectClean(
      "Правило 6: адрес — to(...); push/replace/prefetch из useRouter не деструктурируйте — пишите router.push(to(...)).",
      scan(APP_ONLY, findHardcodedHref, ["_shell/paths.ts"]),
    );
  });
});

describe("правило 7: нет кириллицы в разметке и строках", () => {
  it("самопроверка", () => {
    expect(findCyrillic('const t = "Привет";')).toHaveLength(1);
    expect(findCyrillic("const t = 'Привет';")).toHaveLength(1);
    expect(findCyrillic("const t = `Привет ${n}`;")).toHaveLength(1);
    expect(findCyrillic("<p>Привет</p>")).toHaveLength(1);
    expect(findCyrillic('<p aria-label="Назад" />')).toHaveLength(1);
    expect(findCyrillic("<p>{t.hello}</p>")).toHaveLength(0);
    expect(findCyrillic("// Привет")).toHaveLength(0);
    expect(findCyrillic("/* Привет */ const a = 1;")).toHaveLength(0);
    expect(findCyrillic("{/* Привет */}")).toHaveLength(0);
    expect(findCyrillic("/**\n * Привет\n */\nconst a = 1;")).toHaveLength(0);
    expect(findCyrillic("/* а\nб */\nconst t = 'в';").map((h) => h.line)).toEqual([3]);
    // сообщения схем и ошибок в .ts
    expect(findCyrillic('z.string().min(1, "Введите имя")')).not.toHaveLength(0);
    expect(findCyrillic('throw new Error("Не найдено");')).not.toHaveLength(0);
    expect(findCyrillic('z.string().min(1, ru.app.kit.close)')).toHaveLength(0);
  });
  it("в .ts и .tsx из kit и (app) нет кириллицы вне комментариев", () => {
    expectClean(
      "Правило 7: тексты — только из ru.app (src/i18n/ru/app); в клиентском коде — из листового модуля (@/i18n/ru/app/<экран>), не из корня @/i18n/ru.",
      scan([...KIT_ONLY, ...APP_ONLY], findCyrillic),
    );
  });
});

describe("правило 9: версии различают desktop: и mobile:, а не ширина окна", () => {
  it("самопроверка", () => {
    for (const cls of [
      "md:grid-cols-2",
      "sm:flex",
      "lg:px-6",
      "xl:gap-4",
      "2xl:max-w-content",
      "max-sm:hidden",
      "min-md:block",
      "dark:md:flex",
      "md:!p-4",
      "min-[600px]:flex",
      "max-[1023px]:hidden",
      "lg:[&>p]:mt-2",
      "@md:flex",
      "@lg:grid-cols-2",
      "@[600px]:flex",
      "@max-md:hidden",
      "@min-[30rem]:block",
      "@md/card:flex",
    ]) {
      expect(findWidthVariant(`className="flex ${cls}"`), cls).toHaveLength(1);
    }
    expect(findWidthVariant("cn(\"a\", 'md:grid-cols-2')")).toHaveLength(1);
    expect(findWidthVariant("const s = `@media (min-width: 600px) { }`;")).toHaveLength(1);
    expect(findWidthVariant("const s = `@media (max-width:600px)`;")).toHaveLength(1);
    expect(findWidthVariant("const s = `@media (width >= 40rem)`;")).toHaveLength(1);
    expect(findWidthVariant("const s = `@media (600px <= width)`;")).toHaveLength(1);
    expect(findWidthVariant('window.matchMedia("(min-width: 1024px)")')).toHaveLength(1);
    expect(findWidthVariant('matchMedia("(600px <= width <= 900px)")')).toHaveLength(1);
    expect(findWidthVariant('const wide = useMediaQuery("(min-width: 1024px)");')).toHaveLength(1);
    expect(findWidthVariant("const wide = useMediaQuery(`(width > 600px)`);")).toHaveLength(1);
    expect(findWidthVariant("if (window.innerWidth > 1024) {}")).toHaveLength(1);
    expect(findWidthVariant("const w = innerWidth;")).toHaveLength(1);
    expect(findWidthVariant("const w = window.outerWidth;")).toHaveLength(1);
    expect(findWidthVariant("const w = document.documentElement.clientWidth;")).toHaveLength(1);
    expect(findWidthVariant("if (el.clientWidth > 600) {}")).toHaveLength(1);
    expect(findWidthVariant("const w = screen.width;")).toHaveLength(1);
    expect(findWidthVariant("if (window.screen.width < 600) {}")).toHaveLength(1);
    expect(findWidthVariant("const clientWidthLabel = 1;")).toHaveLength(0);
    expect(findWidthVariant("const w = size.width;")).toHaveLength(0);
    expect(findWidthVariant("const screenWidthLabel = 1;")).toHaveLength(0);
    // Не варианты по ширине.
    expect(findWidthVariant('<Button variant="quiet" size="sm">')).toHaveLength(0);
    expect(findWidthVariant('const s = { sm: "a", md: "b" };')).toHaveLength(0);
    expect(findWidthVariant('className="text-sm"')).toHaveLength(0);
    expect(findWidthVariant('className="@container"')).toHaveLength(0);
    expect(findWidthVariant('const e = "a@b.kz";')).toHaveLength(0);
    expect(findWidthVariant('useMediaQuery("(prefers-reduced-motion: reduce)")')).toHaveLength(0);
    expect(findWidthVariant("const innerWidthLabel = 1;")).toHaveLength(0);
    expect(findWidthVariant("const w = window.screen.availWidth;")).toHaveLength(1);
    for (const cls of [
      "desktop:grid-cols-2",
      "mobile:min-h-control",
      "has-checked:border-action",
      "hover:opacity-90",
      "min-h-control",
      "min-h-control-sm",
      "max-w-content",
      "text-sm",
      "data-[state=open]:bg-surface",
      "aria-[current=page]:text-ink",
      "peer-checked:[&>svg]:opacity-100",
    ]) {
      expect(findWidthVariant(`className="flex ${cls}"`), cls).toHaveLength(0);
    }
    // Ключи объекта и обычный код — не варианты.
    expect(findWidthVariant('const SIZES = { md: "min-h-control", sm: "min-h-control-sm" };')).toHaveLength(0);
    expect(findWidthVariant("function f(width: number) { return width; }")).toHaveLength(0);
    expect(findWidthVariant('window.matchMedia("(prefers-reduced-motion: reduce)")')).toHaveLength(0);
    expect(findWidthVariant("const s = `@media (prefers-color-scheme: dark)`;")).toHaveLength(0);
    expect(findWidthVariant("// md:grid-cols-2 в комментарии")).toHaveLength(0);
  });
  it("в .ts и .tsx из kit и (app) нет sm:, md:, lg:, xl:, max-*: и @media по ширине", () => {
    expectClean(
      "Правило 9: версии различают варианты desktop: и mobile: (tokens.css), а не ширина окна.",
      scan(KIT_AND_APP, findWidthVariant),
    );
  });
});

describe("правило 10: button-styles импортируют только файлы kit", () => {
  it("самопроверка", () => {
    expect(findKitInternalImport('import { lookClasses } from "@/kit/button-styles";')).toHaveLength(1);
    expect(findKitInternalImport('import { x } from "../../kit/button-styles";')).toHaveLength(1);
    expect(findKitInternalImport('import { x } from "../src/kit/button-styles";')).toHaveLength(1);
    expect(findKitInternalImport('const m = await import("@/kit/button-styles");')).toHaveLength(1);
    expect(findKitInternalImport('import { Button, buttonClasses } from "@/kit";')).toHaveLength(0);
    expect(findKitInternalImport('import { ButtonLink } from "@/kit/Button";')).toHaveLength(0);
    expect(findKitInternalImport('import { lookClasses } from "./button-styles";')).toHaveLength(0);
    expect(findKitInternalImport("// from \"@/kit/button-styles\"")).toHaveLength(0);
  });
  it("вне src/kit нет импорта @/kit/button-styles", () => {
    expectClean("Правило 10: кнопки — из @/kit, внутренний button-styles — только для kit.", scan(OUTSIDE_KIT, findKitInternalImport));
  });
});

describe("правило 12: в экранах нет отрицательных полей", () => {
  it("самопроверка", () => {
    expect(findNegativeMargin('<div className="-ml-6">')).toHaveLength(1);
    expect(findNegativeMargin('<div className="flex -mx-4 gap-2">')).toHaveLength(1);
    expect(findNegativeMargin('<div className="mobile:-mt-2">')).toHaveLength(1);
    expect(findNegativeMargin('cn("a", "-m-1")')).toHaveLength(1);
    expect(findNegativeMargin('<div className="-mb-px">')).toHaveLength(1);
    expect(findNegativeMargin('<div className="-ms-2 -me-2">')).toHaveLength(2);
    expect(findNegativeMargin('<div className="ml-6 mx-4 mt-2 m-1">')).toHaveLength(0);
    expect(findNegativeMargin('<div className="-translate-x-1 -translate-y-2">')).toHaveLength(0);
    expect(findNegativeMargin('<div className="-mt-0">')).toHaveLength(1);
    expect(findNegativeMargin('const x = a-m-1;')).toHaveLength(0);
    expect(findNegativeMargin("{/* -ml-6 в комментарии */}")).toHaveLength(0);
  });
  it("в src/app/(app) нет -m*-N", () => {
    expectClean("Правило 12: отрицательных полей в экранах нет — нужен компонент kit.", scan(APP_ONLY, findNegativeMargin));
  });
});

describe("правило 11: вне src/kit kit импортируется только как @/kit", () => {
  it("самопроверка", () => {
    expect(findKitDeepImport('import { ButtonLink } from "@/kit/Button";')).toHaveLength(1);
    expect(findKitDeepImport('import { cn } from "@/kit/cn";')).toHaveLength(1);
    expect(findKitDeepImport('import { cn } from "../../kit/cn";')).toHaveLength(1);
    expect(findKitDeepImport('const m = await import("@/kit/Sheet");')).toHaveLength(1);
    expect(findKitDeepImport('import { lookClasses } from "@/kit/button-styles";')).toHaveLength(1);
    expect(findKitDeepImport('import { html } from "@/kit/test-utils";')).toHaveLength(1);
    expect(findKitDeepImport('import { html } from "@/kit/test-utils";', true)).toHaveLength(0);
    expect(findKitDeepImport('import { Button, cn } from "@/kit";')).toHaveLength(0);
    expect(findKitDeepImport('import { getTheme } from "@/kit/theme";')).toHaveLength(0);
    expect(findKitDeepImport('import { fontVariables } from "@/kit/fonts";')).toHaveLength(0);
    expect(findKitDeepImport('import { TOKENS } from "@/kit/tokens";')).toHaveLength(0);
    expect(findKitDeepImport('const { Guide } = await import("@/kit/Guide");')).toHaveLength(0);
    expect(findKitDeepImport('import { Milestone } from "@/kit/Milestone";')).toHaveLength(0);
    expect(findKitDeepImport('import { guideSteps } from "@/kit/guide-logic";')).toHaveLength(1);
    expect(findKitDeepImport('vi.mock("@/kit/theme", () => ({}));', true)).toHaveLength(0);
    expect(findKitDeepImport('import { x } from "./kitchen/a";')).toHaveLength(0);
    expect(findKitDeepImport('import { x } from "@/modules/toolkit/a";')).toHaveLength(0);
    expect(findKitDeepImport('// import { cn } from "@/kit/cn"')).toHaveLength(0);
  });
  it("вне src/kit (с тестами) нет @/kit/<модуль>, кроме theme, fonts, tokens, слоя подсказок и test-utils в тестах", () => {
    const violations: string[] = [];
    for (const f of OUTSIDE_KIT_WITH_TESTS) {
      for (const h of findKitDeepImport(f.text, /\.test\.tsx?$/.test(f.rel))) violations.push(`${f.rel}:${h.line}  ${h.text}`);
    }
    expectClean("Правило 11: kit — только из @/kit.", violations);
  });
});

describe("правило 8: в ru.app нет слов «демо», «комиссия», «эскроу»", () => {
  it("самопроверка", () => {
    expect(findDemoWord({ a: "Комиссия 4%" })).toHaveLength(1);
    expect(findDemoWord({ a: "Без комиссии" })).toHaveLength(1);
    expect(findDemoWord({ a: "Эскроу-счёт" })).toHaveLength(1);
    expect(findDemoWord({ a: "Деньги в банке под защитой" })).toHaveLength(0);
    expect(findDemoWord({ a: "Демо-режим" })).toHaveLength(1);
    expect(findDemoWord({ a: { b: "это ДЕМО" } })).toHaveLength(1);
    expect(findDemoWord({ a: (n: number) => `демо ${n}` })).not.toHaveLength(0);
    expect(findDemoWord({ a: "Закрыть", b: { c: (n: number) => `Ещё ${n}` } })).toHaveLength(0);
  });
  it("значения ru.app не содержат «демо»", () => {
    expect(Object.keys(ru.app).length).toBeGreaterThan(0);
    expectClean("Правило 8: слова «демо» в интерфейсе нового вида нет.", findDemoWord(ru.app));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 13. Деньги, телефон, ИИН/БИН, IBAN — только своим полем
// ---------------------------------------------------------------------------------------------------------------------

/** Имена полей, которые вводятся только компонентом с маской (`MoneyField`, `PhoneField`, `IinField`, `IbanField`). */
const MASKED_NAME = /^(?:price|priceFrom|amount|money|measurementFee|phone|iin|bin|binIin|directorIin|iban)$/i;

/** 13. Голый `TextField` с именем поля денег, телефона, ИИН/БИН или IBAN. */
export function findBareMaskedField(src: string): Hit[] {
  const code = stripComments(src);
  const hits: Hit[] = [];
  for (const m of code.matchAll(/<TextField\b[^>]*?\bname=["'](\w+)["']/gs)) {
    if (!MASKED_NAME.test(m[1] ?? "")) continue;
    hits.push({ line: code.slice(0, m.index).split("\n").length, text: `<TextField name="${m[1]}">` });
  }
  return hits;
}

describe("правило 13: поля денег, телефона, ИИН/БИН и IBAN — только своим компонентом", () => {
  it("самопроверка", () => {
    expect(findBareMaskedField('<TextField label="Цена" name="price" inputMode="numeric" />')).toHaveLength(1);
    expect(findBareMaskedField('<TextField\n  label="IBAN"\n  name="iban"\n/>')).toHaveLength(1);
    expect(findBareMaskedField('<TextField label="Телефон" name="phone" />')).toHaveLength(1);
    expect(findBareMaskedField('<TextField label="ИИН" name="directorIin" />')).toHaveLength(1);
    expect(findBareMaskedField('<MoneyField label="Цена" name="price" />')).toHaveLength(0);
    expect(findBareMaskedField('<TextField label="Название" name="title" />')).toHaveLength(0);
    expect(findBareMaskedField('<TextField label="Дней" name="days" />')).toHaveLength(0);
    expect(findBareMaskedField('{/* <TextField name="price" /> */}')).toHaveLength(0);
  });
  it("в src/app/(app) нет голого TextField для денег, телефона, ИИН/БИН и IBAN", () => {
    const violations: string[] = [];
    for (const f of APP_ONLY) for (const h of findBareMaskedField(f.text)) violations.push(`${f.rel}:${h.line}  ${h.text}`);
    expectClean("Правило 13: деньги, телефон, ИИН/БИН, IBAN — MoneyField, PhoneField, IinField, IbanField из @/kit.", violations);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 14–15. Сбой действия — через handleActionError (устаревшая вкладка после выкладки, спека 2026-12-15, §3.1)
// ---------------------------------------------------------------------------------------------------------------------

/** Весь src без тестов: правила 14 и 15 смотрят и kit, и экраны, и модули. */
const ALL_SRC = collect(readdirSync(SRC));

/**
 * 14. Прямой вызов `failureOf(` или `networkFailureText(`: текст сбоя связи без проверки устаревшей вкладки. Вызывающий
 * берёт `handleActionError` (`@/kit`), который сам зовёт `failureOf`. Импорт и упоминание в комментарии — не вызов.
 */
export function findFailureCall(src: string): Hit[] {
  return matchLines(stripComments(src), /\b(?:failureOf|networkFailureText)\s*\(/);
}

/** Где вызов `failureOf(` / `networkFailureText(` разрешён: их дом и единственная обёртка. */
const FAILURE_CALL_HOMES = ["src/kit/network.ts", "src/kit/stale-action.ts"];

/** Директива модуля (`"use client"` / `"use server"` первой строкой кода, комментарии над ней не мешают) или `null`. */
export function directiveOf(src: string): "client" | "server" | null {
  const m = /^\s*["']use (client|server)["']/.exec(stripComments(src));
  return m ? (m[1] as "client" | "server") : null;
}

/** Откуда файл берёт значения: `import … from "x"` и `export … from "x"`, без `import type` / `export type`. */
export function valueImports(src: string): string[] {
  const code = stripComments(src);
  return [...code.matchAll(/\b(import|export)\s+(?!type\b)[^"';]*?\bfrom\s*["']([^"']+)["']/g)].map((m) => m[2] ?? "");
}

/**
 * Путь импорта → известный файл (`@/…` и относительные; `.ts`, `.tsx`, `index`), иначе `null` (пакеты, тесты). Пути —
 * как `SourceFile.rel` (`src/…`, через «/»).
 */
function resolveImport(fromRel: string, spec: string, known: ReadonlySet<string>): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith(".")) base = path.posix.join(path.posix.dirname(fromRel), spec);
  else return null;
  return [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`].find((candidate) => known.has(candidate)) ?? null;
}

/**
 * Файл сам разбирает сбой действия: общий помощник, распознавание устаревшей вкладки, форма или окно подтверждения kit.
 *
 * Сторож смотрит файл, а не вызов: файл с одним из этих имён проходит целиком, даже если какой-то вызов в нём ошибку
 * не разбирает. Такие вызовы (на 15.12.2026) намеренно уходят в границу ошибок (`(app)/error.tsx`: перезагрузка или
 * «Сайт обновился»), а в `ERROR_BOUNDARY_ONLY` не записаны, потому что файл проходит за счёт соседнего вызова:
 * - `src/app/(app)/login/LoginFlow.tsx` — `haveAccountAction` в `HaveAccount` (`startTransition` без `catch`; отказ
 *   сервера — тостом), файл проходит за счёт `useActionForm`;
 * - `src/app/(app)/register/executor/RegisterWizard.tsx` — `forgetMasterChoiceAction` (`startTransition` без `catch`),
 *   проходит за счёт `useActionForm`;
 * - `src/app/(app)/operator/disputes/[id]/ResolveForm.tsx` — `previewSplitAction` (`try/finally` без `catch`),
 *   проходит за счёт `ConfirmDialog`.
 * Новый такой вызов — тоже сюда, с файлом и причиной.
 */
const HANDLES_ACTION_ERROR = /\b(?:handleActionError|isStaleAction|useActionForm|ConfirmDialog)\b/;

/**
 * Клиентские файлы, где ошибка действия намеренно уходит в границу ошибок (`(app)/error.tsx`, `global-error.tsx`; там
 * `useStaleRecovery`: перезагрузка или «Сайт обновился»), — с причиной.
 */
const ERROR_BOUNDARY_ONLY: Record<string, string> = {
  "src/app/(app)/_shell/LogoutButton.tsx": "выход — startTransition без catch: сбой уходит в границу ошибок",
  "src/app/(app)/_shell/AvatarMenu.tsx": "выход и тема в меню профиля — startTransition без catch: сбой уходит в global-error",
};

/** Фоновый вызов без участия человека: сбой ему не показывают (он ничего не нажимал), файл глушит его сам. */
const BACKGROUND_ONLY: Record<string, string> = {
  "src/app/(app)/_shell/MarkRead.tsx": "уведомления открытой карточки прочитаны — не удалось, останутся непрочитанными",
};

/** Клиентские файлы, которые вызывают действие через обёртку, а она сама разбирает сбой (и сама проходит сторож). */
const HANDLED_BY: Record<string, string> = {
  "src/app/(app)/deals/[id]/sign/[docId]/_parts/SignArea.tsx": "src/app/(app)/deals/[id]/sign/[docId]/_parts/sign-call.ts",
  "src/app/(app)/operator/_parts/ChatModeration.tsx": "src/app/(app)/operator/_parts/form.ts",
  "src/app/(app)/operator/consents/_parts/RevocationDecision.tsx": "src/app/(app)/operator/_parts/form.ts",
  "src/app/(app)/operator/executors/new/AddExecutorForm.tsx": "src/app/(app)/operator/_parts/form.ts",
  "src/app/(app)/operator/executors/[id]/_parts/ReviewForms.tsx": "src/app/(app)/operator/_parts/form.ts",
  "src/app/(app)/operator/executors/[id]/_parts/SegmentForm.tsx": "src/app/(app)/operator/_parts/form.ts",
  "src/app/(app)/operator/kyc/_parts/KycDecision.tsx": "src/app/(app)/operator/_parts/form.ts",
  "src/app/(app)/operator/money/_parts/OperationDecision.tsx": "src/app/(app)/operator/_parts/form.ts",
  "src/app/(app)/operator/settings/SettingsForms.tsx": "src/app/(app)/operator/_parts/form.ts",
};

/**
 * 15. Клиентский файл (`"use client"`), который импортирует модуль `"use server"`, разбирает сбой действия сам
 * (`HANDLES_ACTION_ERROR`), через обёртку из `HANDLED_BY` (файл импортирует её, она проходит правило) или стоит в
 * `ERROR_BOUNDARY_ONLY` или `BACKGROUND_ONLY`. Ответ — нарушители (пути).
 */
export function findUnhandledActionCallers(files: SourceFile[]): string[] {
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const handles = (f: SourceFile | undefined) => f !== undefined && HANDLES_ACTION_ERROR.test(stripComments(f.text));
  return actionCallers(files)
    .filter(({ file, imported }) => {
      if (handles(file) || file.rel in ERROR_BOUNDARY_ONLY || file.rel in BACKGROUND_ONLY) return false;
      const wrapper = HANDLED_BY[file.rel];
      return !(wrapper !== undefined && imported.includes(wrapper) && handles(byRel.get(wrapper)));
    })
    .map(({ file }) => file.rel);
}

/** Клиентские файлы, которые импортируют модуль `"use server"`, и что они импортируют (известные файлы). */
function actionCallers(files: SourceFile[]): { file: SourceFile; imported: (string | null)[] }[] {
  const known = new Set(files.map((f) => f.rel));
  const servers = new Set(files.filter((f) => directiveOf(f.text) === "server").map((f) => f.rel));
  return files
    .filter((f) => directiveOf(f.text) === "client")
    .map((file) => ({ file, imported: valueImports(file.text).map((spec) => resolveImport(file.rel, spec, known)) }))
    .filter(({ imported }) => imported.some((rel) => rel !== null && servers.has(rel)));
}

describe("правило 14: текст сбоя связи — только через handleActionError", () => {
  it("самопроверка", () => {
    expect(findFailureCall("state.setError(networkFailureText(env.online?.()));")).toHaveLength(1);
    expect(findFailureCall("const text = failureOf(error, online);")).toHaveLength(1);
    expect(findFailureCall("toast.error(networkFailureText ());")).toHaveLength(1);
    expect(findFailureCall('import { failureOf, networkFailureText } from "@/kit";')).toHaveLength(0);
    expect(findFailureCall("// раньше: networkFailureText()")).toHaveLength(0);
    expect(findFailureCall("const view = handleActionError(e, { online });")).toHaveLength(0);
  });
  it("вызовы failureOf( и networkFailureText( — только в kit/network.ts и kit/stale-action.ts", () => {
    expectClean("Правило 14: сбой действия — handleActionError из @/kit (устаревшая вкладка перезагружается).", scan(ALL_SRC, findFailureCall, FAILURE_CALL_HOMES));
  });
});

describe("правило 15: каждый клиентский вызов server action разбирает сбой", () => {
  it("самопроверка: директивы и импорты", () => {
    expect(directiveOf('"use client";\nimport x from "y";')).toBe("client");
    expect(directiveOf("// шапка\n/* ещё */\n'use server';\n")).toBe("server");
    expect(directiveOf('import "x";\n"use client";')).toBeNull();
    expect(valueImports('import { a } from "./actions";\nimport type { B } from "./types";\nexport { c } from "../c";')).toEqual(["./actions", "../c"]);
    expect(valueImports('import {\n  a,\n  b,\n} from "@/x";')).toEqual(["@/x"]);
    expect(valueImports('// import { a } from "./actions";')).toEqual([]);
  });
  it("самопроверка: нарушитель ловится, разбор сам, обёртка и граница ошибок — нет", () => {
    const file = (rel: string, text: string): SourceFile => ({ rel, ext: ".tsx", text });
    const actions = file("src/app/(app)/x/actions.ts", '"use server";\nexport async function goAction() {}');
    const bare = file("src/app/(app)/x/Bare.tsx", '"use client";\nimport { goAction } from "./actions";\nvoid goAction();');
    const typeOnly = file("src/app/(app)/x/TypeOnly.tsx", '"use client";\nimport type { goAction } from "./actions";');
    const own = file("src/app/(app)/x/Own.tsx", '"use client";\nimport { handleActionError } from "@/kit";\nimport { goAction } from "./actions";');
    const server = file("src/app/(app)/x/page.tsx", 'import { goAction } from "./actions";\n<form action={goAction} />');
    expect(findUnhandledActionCallers([actions, bare, typeOnly, own, server])).toEqual(["src/app/(app)/x/Bare.tsx"]);
    // Файлы в списках существуют (переименование не оставит запись-призрак).
    for (const rel of [...Object.keys(ERROR_BOUNDARY_ONLY), ...Object.keys(BACKGROUND_ONLY), ...Object.keys(HANDLED_BY), ...Object.values(HANDLED_BY)]) {
      expect(ALL_SRC.some((f) => f.rel === rel), rel).toBe(true);
    }
  });
  it("клиентский файл с server action: handleActionError / isStaleAction / useActionForm / ConfirmDialog, обёртка или граница ошибок", () => {
    // Обход видит настоящие вызовы (на 15.12.2026 — несколько десятков клиентских файлов), а не пустое множество.
    expect(actionCallers(ALL_SRC).length).toBeGreaterThan(50);
    expectClean(
      "Правило 15: сбой server action — handleActionError (или useActionForm / ConfirmDialog); иначе — HANDLED_BY, ERROR_BOUNDARY_ONLY или BACKGROUND_ONLY с причиной.",
      findUnhandledActionCallers(ALL_SRC),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 16. Ссылки next/link — только в kit и оболочке (предзагрузка, спека 2026-12-15, §3.2)
// ---------------------------------------------------------------------------------------------------------------------

/** Где импорт значения из `next/link` разрешён: kit (`IntentLink`, `ButtonLink`, `BackLink`, …) и оболочка (вкладки, меню). */
const LINK_HOMES = ["src/kit/", "src/app/(app)/_shell/"];

/**
 * 16. Импорт значения из `next/link` (сам `Link`: по умолчанию, `default as`, `* as`, реэкспорт, `import()`): экран сам
 * решал бы, предзагружать ли адрес. Экраны берут `IntentLink` (по намерению) или ссылки kit. `useLinkStatus` и типы
 * (`import type`, `{ type LinkProps }`) — не нарушение.
 */
export function findLinkImport(src: string): Hit[] {
  const code = stripComments(src);
  const lineOf = (index: number) => code.slice(0, index).split("\n").length;
  const hits: Hit[] = [];
  for (const m of code.matchAll(/\b(?:import|export)\s+(?!type\b)([^"';]*?)\bfrom\s*["']next\/link["']/g)) {
    const clause = m[1] ?? "";
    const braced = /\{([^}]*)\}/.exec(clause);
    const outside = clause.replace(/\{[^}]*\}/, "").replace(/,/g, "").trim();
    const named = (braced?.[1] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "" && !/^type\s/.test(part) && !/^useLinkStatus(?:\s+as\s+\w+)?$/.test(part));
    if (outside !== "" || named.length > 0) hits.push({ line: lineOf(m.index), text: m[0].replace(/\s+/g, " ").trim() });
  }
  for (const m of code.matchAll(/\bimport\s*\(\s*["'`]next\/link["'`]\s*\)/g)) hits.push({ line: lineOf(m.index), text: m[0] });
  return hits;
}

describe("правило 16: next/link импортируют только kit и оболочка", () => {
  it("самопроверка", () => {
    expect(findLinkImport('import Link from "next/link";')).toHaveLength(1);
    expect(findLinkImport('import Link, { useLinkStatus } from "next/link";')).toHaveLength(1);
    expect(findLinkImport('import { default as L } from "next/link";')).toHaveLength(1);
    expect(findLinkImport('import * as L from "next/link";')).toHaveLength(1);
    expect(findLinkImport('export { default } from "next/link";')).toHaveLength(1);
    expect(findLinkImport('const L = await import("next/link");')).toHaveLength(1);
    expect(findLinkImport('import {\n  default as L,\n} from "next/link";')).toHaveLength(1);
    expect(findLinkImport('import { useLinkStatus } from "next/link";')).toHaveLength(0);
    expect(findLinkImport('import type { LinkProps } from "next/link";')).toHaveLength(0);
    expect(findLinkImport('import { type LinkProps, useLinkStatus } from "next/link";')).toHaveLength(0);
    expect(findLinkImport('import { IntentLink } from "@/kit";')).toHaveLength(0);
    expect(findLinkImport('import Link from "next/linkish";')).toHaveLength(0);
    expect(findLinkImport('// import Link from "next/link";')).toHaveLength(0);
  });
  it("вне src/kit и src/app/(app)/_shell нет импорта Link из next/link", () => {
    // Обход видит настоящие импорты (kit и оболочка), а не пустое множество.
    expect(ALL_SRC.filter((f) => findLinkImport(f.text).length > 0).length).toBeGreaterThan(10);
    const outside = ALL_SRC.filter((f) => !LINK_HOMES.some((home) => f.rel.startsWith(home)));
    expectClean(
      "Правило 16: экран берёт IntentLink (предзагрузка по намерению) или ссылку kit (ButtonLink, BackLink, ListRow, TextLink), а не next/link.",
      scan(outside, findLinkImport),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 17. Распознавание устаревшего действия — только в клиентском модуле (спека 2026-12-15, §3.1)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * 17. Упоминание `unstable_isUnrecognizedActionError` в коде (импорт, реэкспорт, вызов; комментарий — не в счёт).
 * `next/navigation` запрещает его в графе серверных компонентов, а `check` проект не собирает: ошибку увидит только
 * `next build` (так она дожила от A1 до A4). Поэтому модуль, который его упоминает, — только с `"use client"`; чистые
 * проверки для серверной отрисовки (`isStaleText`) — в модуле без директивы (`kit/network.ts`).
 */
export function findUnrecognizedActionApi(src: string): Hit[] {
  return matchLines(stripComments(src), /\bunstable_isUnrecognizedActionError\b/);
}

/** Нарушители правила 17: файлы без `"use client"`, где код упоминает `unstable_isUnrecognizedActionError`. */
export function findServerReachableStaleApi(files: SourceFile[]): string[] {
  return scan(
    files.filter((f) => directiveOf(f.text) !== "client"),
    findUnrecognizedActionApi,
  );
}

describe("правило 17: unstable_isUnrecognizedActionError — только в модулях с \"use client\"", () => {
  it("самопроверка", () => {
    const file = (rel: string, text: string): SourceFile => ({ rel, ext: ".ts", text });
    const client = file("src/kit/a.ts", '"use client";\nimport { unstable_isUnrecognizedActionError } from "next/navigation";');
    const shared = file("src/kit/b.ts", 'import { unstable_isUnrecognizedActionError as known } from "next/navigation";');
    const reexport = file("src/kit/c.ts", 'export { unstable_isUnrecognizedActionError } from "next/navigation";');
    const server = file("src/kit/d.ts", '"use server";\nimport { unstable_isUnrecognizedActionError } from "next/navigation";');
    const comment = file("src/kit/e.ts", "// unstable_isUnrecognizedActionError — только в клиентском модуле\nexport const x = 1;");
    const late = file("src/kit/f.ts", 'import "x";\n"use client";\nimport { unstable_isUnrecognizedActionError } from "next/navigation";');
    expect(findServerReachableStaleApi([client, shared, reexport, server, comment, late]).map((v) => v.split(":")[0])).toEqual([
      "src/kit/b.ts",
      "src/kit/c.ts",
      "src/kit/d.ts",
      "src/kit/f.ts",
    ]);
  });
  it("в src без тестов модуль, упоминающий unstable_isUnrecognizedActionError, начинается с \"use client\"", () => {
    // Обход видит настоящее использование (kit/stale-action.ts), а не пустое множество.
    expect(ALL_SRC.filter((f) => findUnrecognizedActionApi(f.text).length > 0).map((f) => f.rel)).toContain("src/kit/stale-action.ts");
    expectClean(
      'Правило 17: unstable_isUnrecognizedActionError — только в модуле с "use client" (kit/stale-action.ts); чистую проверку для серверной отрисовки кладите в модуль без директивы (kit/network.ts).',
      findServerReachableStaleApi(ALL_SRC),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 18. Слой подсказок — только из ленивого runtime и витрины (спека 2026-12-15, §4.3, R8)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Кто может брать `@/kit/Guide`, `@/kit/Intro`, `@/kit/Milestone` (правило 11 разрешает их как прямые модули): ленивый
 * `runtime` подсказок (его грузят `import()` из `GuideMount` и листа «Как это работает») и витрина `/ui-kit`. Статический
 * импорт с экрана или из оболочки тихо втянул бы слой в общий чанк каждой страницы — маркер `check-chunks` ловит тексты,
 * а не код kit.
 */
const GUIDE_LAYER_HOMES = ["src/app/(app)/_guides/runtime.tsx", "src/app/(app)/ui-kit/"];

/** 18. Импорт слоя подсказок (`from`, `import()`, `export … from`; `@/kit/…` и относительный путь в kit). */
export function findGuideLayerImport(src: string): Hit[] {
  return matchLines(stripComments(src), /["'`](?:@\/kit\/|(?:\.{1,2}\/)+(?:[^"'`]*\/)?kit\/)(?:Guide|Intro|Milestone)["'`]/);
}

describe("правило 18: Guide, Intro и Milestone импортируют только _guides/runtime.tsx и /ui-kit", () => {
  it("самопроверка", () => {
    expect(findGuideLayerImport('import { Guide } from "@/kit/Guide";')).toHaveLength(1);
    expect(findGuideLayerImport('const { Intro } = await import("@/kit/Intro");')).toHaveLength(1);
    expect(findGuideLayerImport('export { Milestone } from "../../../kit/Milestone";')).toHaveLength(1);
    expect(findGuideLayerImport('import type { GuideStep } from "@/kit/Guide";')).toHaveLength(1);
    expect(findGuideLayerImport('import { Guidelines } from "@/kit/Guidelines";')).toHaveLength(0);
    expect(findGuideLayerImport('import { Button } from "@/kit";')).toHaveLength(0);
    expect(findGuideLayerImport('// import { Guide } from "@/kit/Guide";')).toHaveLength(0);
  });
  it("вне src/kit (без тестов) слой подсказок берут только runtime подсказок и витрина", () => {
    // Обход видит настоящий импорт (ленивый runtime), а не пустое множество.
    expect(OUTSIDE_KIT.filter((f) => findGuideLayerImport(f.text).length > 0).map((f) => f.rel)).toContain("src/app/(app)/_guides/runtime.tsx");
    const outside = OUTSIDE_KIT.filter((f) => !GUIDE_LAYER_HOMES.some((home) => f.rel === home || (home.endsWith("/") && f.rel.startsWith(home))));
    expectClean(
      "Правило 18: Guide, Intro и Milestone — только из src/app/(app)/_guides/runtime.tsx (лениво) и /ui-kit; экран подключает подсказки через GuideMount.",
      scan(outside, findGuideLayerImport),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 19. Слой подсказок и лист «Как это работает» — только лениво (спека 2026-12-15, §4.3; m2 ревью B3)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Модули, которые грузятся только `import()` (или `next/dynamic`): слой подсказок с текстами и kit-слоем, лист «Как
 * это работает» и сценарии экранов с текстами ролей (их берёт только ленивый `runtime`; Minor 2 итогового ревью B).
 * Статический импорт с экрана или из оболочки втянул бы их в JS каждой страницы, а `check-chunks` смотрит только
 * `/login`. `import type` стирается при сборке — разрешён.
 */
const LAZY_ONLY = ["src/app/(app)/_guides/runtime.tsx", "src/app/(app)/_guides/HowItWorksSheet.tsx", "src/app/(app)/_guides/scenarios.ts"];
/** Точки входа: их грузит `import()` (обход проверяет, что так и есть). `scenarios` приходит вместе с `runtime`. */
const LAZY_ENTRIES = LAZY_ONLY.slice(0, 2);
/** Кому статический импорт ленивого модуля можно: его собственные тесты и ленивый модуль, который его законно берёт. */
const LAZY_ALLOWED: Readonly<Record<string, readonly string[]>> = {
  "src/app/(app)/_guides/runtime.tsx": ["src/app/(app)/_guides/runtime.dom.test.tsx"],
  "src/app/(app)/_guides/HowItWorksSheet.tsx": ["src/app/(app)/_guides/HowItWorksSheet.dom.test.tsx"],
  "src/app/(app)/_guides/scenarios.ts": ["src/app/(app)/_guides/runtime.tsx", "src/app/(app)/_guides/scenarios.test.ts"],
};
/** Сам сторож: образцы самопроверки — в строках. */
const LAZY_OWN_TESTS = ["src/kit/guards.test.ts"];

/** Весь src вместе с тестами: правило 19 смотрит и тесты (кроме собственных тестов ленивых модулей). */
const ALL_SRC_WITH_TESTS = collect(readdirSync(SRC), true);
const ALL_SRC_KNOWN = new Set(ALL_SRC_WITH_TESTS.map((f) => f.rel));

/** Статические импорты значений: `import … from`, `export … from` (без `import type`) и `import "x"` ради побочного эффекта. */
export function staticImports(src: string): string[] {
  const bare = [...stripComments(src).matchAll(/\bimport\s+["']([^"']+)["']/g)].map((m) => m[1] ?? "");
  return [...valueImports(src), ...bare];
}

/** 19. Какие ленивые модули файл `fromRel` импортирует статически (`known` — известные файлы для разрешения путей). */
export function findEagerLazyImport(fromRel: string, src: string, known: ReadonlySet<string>): string[] {
  return staticImports(src)
    .map((spec) => resolveImport(fromRel, spec, known))
    .filter((target): target is string => target !== null && LAZY_ONLY.includes(target));
}

/** 19. Статические импорты ленивых модулей, которые файлу `fromRel` не разрешены (`LAZY_ALLOWED`). */
export function findLazyViolations(fromRel: string, src: string, known: ReadonlySet<string>): string[] {
  if (LAZY_OWN_TESTS.includes(fromRel)) return [];
  return findEagerLazyImport(fromRel, src, known).filter((target) => !(LAZY_ALLOWED[target] ?? []).includes(fromRel));
}

describe("правило 19: _guides/runtime, HowItWorksSheet и scenarios — только через import()", () => {
  it("самопроверка", () => {
    const known = new Set([...LAZY_ONLY, "src/app/(app)/_guides/runtime-extra.ts"]);
    const mountRel = "src/app/(app)/_guides/GuideMount.tsx";
    const shellRel = "src/app/(app)/_shell/TitleBell.tsx";
    expect(findEagerLazyImport(mountRel, 'import { GuideRuntime } from "./runtime";', known)).toEqual([LAZY_ONLY[0]]);
    expect(findEagerLazyImport(mountRel, 'import "./runtime";', known)).toEqual([LAZY_ONLY[0]]);
    expect(findEagerLazyImport(shellRel, 'export { HowItWorksSheet } from "../_guides/HowItWorksSheet";', known)).toEqual([LAZY_ONLY[1]]);
    expect(findEagerLazyImport(shellRel, 'import { HowItWorksSheet } from "@/app/(app)/_guides/HowItWorksSheet";', known)).toEqual([LAZY_ONLY[1]]);
    expect(findEagerLazyImport(mountRel, 'const m = await import("./runtime");', known)).toEqual([]);
    expect(findEagerLazyImport(shellRel, 'const Sheet = dynamic(() => import("../_guides/HowItWorksSheet"));', known)).toEqual([]);
    expect(findEagerLazyImport(mountRel, 'import type { GuideRuntimeProps } from "./runtime";', known)).toEqual([]);
    expect(findEagerLazyImport(mountRel, 'import { x } from "./runtime-extra";', known)).toEqual([]);
    expect(findEagerLazyImport(mountRel, '// import { GuideRuntime } from "./runtime";', known)).toEqual([]);
    // Сценарии с текстами ролей: экран и оболочка — нарушение; ленивый runtime и тест сценариев — можно.
    const scenarios = "src/app/(app)/_guides/scenarios.ts";
    expect(findLazyViolations(mountRel, 'import { scenarioOf } from "./scenarios";', known)).toEqual([scenarios]);
    expect(findLazyViolations("src/app/(app)/_home/MasterHomeView.tsx", 'import { SCENARIOS } from "@/app/(app)/_guides/scenarios";', known)).toEqual([scenarios]);
    expect(findLazyViolations("src/app/(app)/_guides/runtime.tsx", 'import { scenarioOf } from "./scenarios";', known)).toEqual([]);
    expect(findLazyViolations("src/app/(app)/_guides/scenarios.test.ts", 'import { SCENARIOS } from "./scenarios";', known)).toEqual([]);
    expect(findLazyViolations(mountRel, 'import type { Scenario } from "./scenarios";', known)).toEqual([]);
    // Разрешение — для своего модуля: тест сценариев не может статически брать runtime.
    expect(findLazyViolations("src/app/(app)/_guides/scenarios.test.ts", 'import { GuideRuntime } from "./runtime";', known)).toEqual([LAZY_ONLY[0]]);
    expect(findLazyViolations("src/app/(app)/_guides/runtime.dom.test.tsx", 'import { GuideRuntime } from "./runtime";', known)).toEqual([]);
  });
  it("в src (с тестами) runtime, лист и сценарии статически импортируют только разрешённые файлы", () => {
    // Обход разрешает настоящие пути: import() в GuideMount и в кнопке ведёт ровно к ленивым модулям.
    const lazyTargets = ALL_SRC_WITH_TESTS.flatMap((f) =>
      [...stripComments(f.text).matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((m) => resolveImport(f.rel, m[1] ?? "", ALL_SRC_KNOWN)),
    );
    for (const target of LAZY_ENTRIES) expect(lazyTargets).toContain(target);
    // Обход не пуст: runtime статически берёт сценарии — это разрешённый, а не пропущенный импорт.
    expect(findEagerLazyImport("src/app/(app)/_guides/runtime.tsx", ALL_SRC_WITH_TESTS.find((f) => f.rel === LAZY_ONLY[0])?.text ?? "", ALL_SRC_KNOWN)).toContain(LAZY_ONLY[2]);
    const violations = ALL_SRC_WITH_TESTS.flatMap((f) => findLazyViolations(f.rel, f.text, ALL_SRC_KNOWN).map((target) => `${f.rel} → ${target}`));
    expectClean(
      "Правило 19: _guides/runtime.tsx и HowItWorksSheet.tsx — только через import() или next/dynamic, _guides/scenarios.ts — только из runtime.tsx (import type можно).",
      violations,
    );
  });
});

describe("правило 20: дату и список выбирают только через DateField и Select", () => {
  it("самопроверка", () => {
    expect(findNativePicker('<TextField type="date" />')).toHaveLength(1);
    expect(findNativePicker("<TextField type={'datetime-local'} />")).toHaveLength(1);
    expect(findNativePicker('const props = { type: "date" };')).toHaveLength(1);
    expect(findNativePicker('<datalist id="cities">')).toHaveLength(1);
    expect(findNativePicker("<select>")).toHaveLength(1);
    expect(findNativePicker('<Select options={o} /> <DateField name="date" />')).toHaveLength(0);
    expect(findNativePicker('{/* <input type="date"> под кнопкой */}')).toHaveLength(0);
  });
  it("в src/app и src/kit нет системных полей выбора вне Select.tsx и DateField.tsx", () => {
    const own = new Set(["src/kit/Select.tsx", "src/kit/DateField.tsx"]);
    const files = collect(["kit", "app"]).filter((f) => !own.has(f.rel));
    expectClean("Правило 20: дата — DateField, список — Select, город — CityField из @/kit.", scan(files, findNativePicker));
  });
});
