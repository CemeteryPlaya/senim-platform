// Сторож чанков: в JS страницы входа (/login) не должно быть текстов оператора и правовых документов.
// Запуск по готовой production-сборке: node scripts/check-chunks.mjs [--dist .next]
// Список чанков берём из <dist>/diagnostics/route-bundle-stats.json (его пишет Turbopack при каждой сборке),
// фразы-маркеры — из scripts/check-chunks.markers.txt. Найден маркер — выход с кодом 1.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROUTE = "/login";
const here = path.dirname(fileURLToPath(import.meta.url));

function argValue(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function fail(message) {
  process.stderr.write(`check-chunks: ${message}` + "\n");
  process.exit(1);
}

const dist = argValue("--dist", ".next").replace(/\\/g, "/").replace(/\/+$/, "");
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
for (const chunk of chunkPaths) {
  if (!existsSync(chunk)) fail(`чанк из списка не найден: ${chunk}`);
  const body = readFileSync(chunk, "utf8");
  for (const marker of markers) if (body.includes(marker)) found.push({ chunk, marker });
}

if (found.length > 0) {
  process.stderr.write(`check-chunks: в JS ${ROUTE} найдены тексты, которым там не место (${found.length}):` + "\n");
  for (const { chunk, marker } of found) process.stderr.write(`  ${path.basename(chunk)}: «${marker}»` + "\n");
  process.stderr.write("Клиентский код должен брать тексты из листовых модулей (@/i18n/ru/<зона>), не из корня @/i18n/ru." + "\n");
  process.exit(1);
}
process.stdout.write(`check-chunks: ${ROUTE}: чанков ${chunkPaths.length}, маркеров ${markers.length}, лишних текстов нет` + "\n");
