// Сторож чанков: в JS страницы входа (/login) не должно быть текстов оператора и правовых документов.
// Запуск по готовой production-сборке: node scripts/check-chunks.mjs [--dist .next]
// Список чанков берём из <dist>/diagnostics/route-bundle-stats.json (его пишет Turbopack при каждой сборке),
// фразы-маркеры — из scripts/check-chunks.markers.txt. Найден маркер — выход с кодом 1.
// Положительный контроль: фраза, которая на /login лежит законно (CONTROL), обязана найтись. Иначе сторож мог бы
// молча зеленеть — например, если сборщик начнёт экранировать кириллицу (\uXXXX) или сменит формат чанков.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROUTE = "/login";
const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Фраза-контроль: `kit.stale.text` (src/i18n/ru/app/kit.ts). Её рисуют поле ошибки формы и окно подтверждения
 * (`StaleNotice`), они есть на /login законно. Сменили текст в словаре — поменяйте и здесь (скрипт подскажет).
 */
const CONTROL = { phrase: "Сайт обновился. Обновите страницу", source: "src/i18n/ru/app/kit.ts" };

function fail(message) {
  process.stderr.write(`check-chunks: ${message}` + "\n");
  process.exit(1);
}

/** Аргументы: только `--dist <каталог>` (или `--dist=<каталог>`). Неизвестный аргумент — ошибка, а не тихий `.next`. */
function parseArgs(argv) {
  const options = { dist: ".next" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dist") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) fail("после --dist нужен каталог сборки");
      options.dist = value;
      i += 1;
    } else if (arg.startsWith("--dist=")) {
      const value = arg.slice("--dist=".length);
      if (!value) fail("после --dist= нужен каталог сборки");
      options.dist = value;
    } else {
      fail(`неизвестный аргумент «${arg}»; запуск: node scripts/check-chunks.mjs [--dist <каталог>]`);
    }
  }
  return options;
}

const dist = parseArgs(process.argv.slice(2)).dist.replace(/\\/g, "/").replace(/\/+$/, "");

const controlSource = path.join(here, "..", CONTROL.source);
if (!existsSync(controlSource) || !readFileSync(controlSource, "utf8").includes(CONTROL.phrase)) {
  fail(`фразы-контроля «${CONTROL.phrase}» нет в ${CONTROL.source}: обновите CONTROL в scripts/check-chunks.mjs`);
}

const statsFile = path.join(dist, "diagnostics", "route-bundle-stats.json");
if (!existsSync(statsFile)) fail(`нет файла ${statsFile}: сначала соберите проект (npm run build)`);

const stats = JSON.parse(readFileSync(statsFile, "utf8"));
const entry = Array.isArray(stats) ? stats.find((item) => item.route === ROUTE) : undefined;
if (!entry) fail(`в ${statsFile} нет записи ${ROUTE}`);
const listed = Array.isArray(entry.firstLoadChunkPaths) ? entry.firstLoadChunkPaths : [];
if (listed.length === 0) fail(`у ${ROUTE} пустой список чанков`);

// Пути записаны от корня проекта с префиксом каталога сборки и родным разделителем ОС: приводим к --dist.
const chunkPaths = listed.map((p) => {
  const parts = String(p).replace(/\\/g, "/").split("/");
  return [dist, ...parts.slice(1)].join("/");
});

const markers = readFileSync(path.join(here, "check-chunks.markers.txt"), "utf8")
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line !== "" && !line.startsWith("#"));
if (markers.length === 0) fail("в check-chunks.markers.txt нет маркеров");

const found = [];
let controlSeen = false;
for (const chunk of chunkPaths) {
  if (!existsSync(chunk)) fail(`чанк из списка не найден: ${chunk}`);
  const body = readFileSync(chunk, "utf8");
  if (body.includes(CONTROL.phrase)) controlSeen = true;
  for (const marker of markers) if (body.includes(marker)) found.push({ chunk, marker });
}

if (!controlSeen) {
  fail(
    `в JS ${ROUTE} нет фразы-контроля «${CONTROL.phrase}», которая там должна быть: сборщик изменил формат чанков ` +
      "(например, экранирует кириллицу) или текст ушёл со страницы — поиск маркеров ничего бы не нашёл, сторож не проверяет",
  );
}

if (found.length > 0) {
  process.stderr.write(`check-chunks: в JS ${ROUTE} найдены тексты, которым там не место (${found.length}):` + "\n");
  for (const { chunk, marker } of found) process.stderr.write(`  ${path.basename(chunk)}: «${marker}»` + "\n");
  process.stderr.write("Клиентский код должен брать тексты из листовых модулей (@/i18n/ru/<зона>), не из корня @/i18n/ru." + "\n");
  process.exit(1);
}
process.stdout.write(`check-chunks: ${ROUTE}: чанков ${chunkPaths.length}, маркеров ${markers.length}, лишних текстов нет, контроль найден` + "\n");
