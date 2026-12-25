// Готовит фото стенда: public/stand-photos/manifest.json описывает снимки (источник, кадр), скрипт скачивает оригиналы
// с Unsplash, приводит их к одному виду и записывает рядом .webp вместе с размерами, весом и sha256 в манифесте.
// Запуск из apps/web:  node scripts/stand-photos.mjs --cache <каталог для оригиналов вне репозитория> [--only ключ,ключ]
// Новый снимок: допишите запись в манифест (без width, height, size и sha256 — их заполнит скрипт) и запустите с --only.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const SOURCE_WIDTH = 2400;
/** Пауза между запросами к Unsplash: берём десятки файлов, а не выгружаем каталог. */
const PAUSE_MS = 1300;
const QUALITY = { from: 82, to: 58, step: 4 };
/** Кадр по назначению (use): первый экран компьютера идёт во всю ширину окна, на телефоне он стоит в рамке 4:5; остальное — плитки и просмотр. */
const FRAMES = {
  hero: { width: 2400, height: 1600, maxBytes: 420 * 1024 },
  "hero-phone": { width: 1200, height: 1500, maxBytes: 220 * 1024 },
  default: { width: 1200, height: 800, maxBytes: 160 * 1024 },
};
/** Общий вид: чуть тёплый нейтральный серый, средняя яркость в одном коридоре, цвет немного спокойнее исходного. */
const LOOK = { red: 1.012, blue: 0.975, strength: 0.6, maxGain: 0.06, dark: 135, light: 185, gamma: [0.85, 1.15], saturation: 0.95 };

const here = path.dirname(fileURLToPath(import.meta.url));

function fail(message) {
  process.stderr.write(`stand-photos: ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = { dir: path.join(here, "..", "public", "stand-photos"), cache: undefined, only: undefined };
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]];
    if (!value) fail(`после ${name} нужно значение`);
    if (name === "--dir") options.dir = path.resolve(value);
    else if (name === "--cache") options.cache = path.resolve(value);
    else if (name === "--only") options.only = new Set(value.split(","));
    else fail(`неизвестный аргумент «${name}»`);
  }
  if (!options.cache) fail("укажите --cache <каталог вне репозитория>");
  return options;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

async function original(record, cache) {
  const file = path.join(cache, `${record.unsplashId}-${SOURCE_WIDTH}.jpg`);
  if (existsSync(file)) return file;
  const url = `https://images.unsplash.com/${record.unsplashId}?w=${SOURCE_WIDTH}&q=85&fm=jpg`;
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) fail(`${record.key}: Unsplash ответил ${response.status}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  return file;
}

/** Вырезает кадр нужных пропорций вокруг точки интереса (доли ширины и высоты), zoom — во сколько раз кадр меньше полного. */
async function cropped(file, { width, height }, { x = 0.5, y = 0.5, zoom = 1 } = {}) {
  const upright = await sharp(file).rotate().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = upright.info;
  const cropWidth = Math.floor(Math.min(w, (h * width) / height) / zoom);
  const cropHeight = Math.floor((cropWidth * height) / width);
  const left = Math.round(clamp(x * w - cropWidth / 2, 0, w - cropWidth));
  const top = Math.round(clamp(y * h - cropHeight / 2, 0, h - cropHeight));
  return sharp(upright.data)
    .extract({ left, top, width: cropWidth, height: cropHeight })
    .resize(width, height)
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
}

/** Поправки кадра: баланс белого по почти серым точкам средних тонов и гамма, если снимок темнее или светлее коридора. */
function corrections(data) {
  const sum = [0, 0, 0];
  let neutral = 0;
  let light = 0;
  const total = data.length / 3;
  for (let i = 0; i < data.length; i += 3) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    light += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const max = Math.max(r, g, b);
    if (max < 70 || max > 245 || (max - Math.min(r, g, b)) / max > 0.16) continue;
    neutral += 1;
    sum[0] += r;
    sum[1] += g;
    sum[2] += b;
  }
  const gain = (measured, wanted) => clamp(1 + (wanted / measured - 1) * LOOK.strength, 1 - LOOK.maxGain, 1 + LOOK.maxGain);
  const enough = neutral / total > 0.06;
  const red = enough ? gain(sum[0] / sum[1], LOOK.red) : 1;
  const blue = enough ? gain(sum[2] / sum[1], LOOK.blue) : 1;
  const mean = light / total;
  const wanted = clamp(mean, LOOK.dark, LOOK.light);
  const gamma = clamp(Math.log(wanted / 255) / Math.log(mean / 255), ...LOOK.gamma);
  return { gains: [red, 1, blue], gamma, mean };
}

function applied(data, { gains, gamma }) {
  const tables = gains.map((gain) => Uint8Array.from({ length: 256 }, (_, v) => clamp(Math.round(255 * clamp((v / 255) * gain, 0, 1) ** gamma), 0, 255)));
  const out = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i += 1) out[i] = tables[i % 3][data[i]];
  return out;
}

async function encoded(pixels, { width, height, maxBytes }) {
  let last;
  for (let quality = QUALITY.from; quality >= QUALITY.to; quality -= QUALITY.step) {
    last = await sharp(pixels, { raw: { width, height, channels: 3 } })
      .modulate({ saturation: LOOK.saturation })
      .webp({ quality, effort: 6, smartSubsample: true })
      .toBuffer();
    if (last.length <= maxBytes) return { bytes: last, quality };
  }
  return { bytes: last, quality: QUALITY.to, over: true };
}

const options = parseArgs(process.argv.slice(2));
const manifestFile = path.join(options.dir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
mkdirSync(options.cache, { recursive: true });

for (const record of manifest.photos) {
  if (options.only && !options.only.has(record.key)) continue;
  const frame = FRAMES[record.use] ?? FRAMES.default;
  const { data } = await cropped(await original(record, options.cache), frame, record.crop);
  const look = corrections(data);
  const { bytes, quality, over } = await encoded(applied(data, look), frame);
  if (over) fail(`${record.key}: ${Math.round(bytes.length / 1024)} КБ даже при качестве ${quality}`);
  record.file = `${record.key}.webp`;
  writeFileSync(path.join(options.dir, record.file), bytes);
  Object.assign(record, { width: frame.width, height: frame.height, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  const [red, , blue] = look.gains;
  process.stdout.write(`${record.key}: ${Math.round(bytes.length / 1024)} КБ, q${quality}, R×${red.toFixed(3)} B×${blue.toFixed(3)} γ${look.gamma.toFixed(2)} (яркость ${Math.round(look.mean)})\n`);
}

const known = new Set(manifest.photos.map((record) => record.file));
for (const file of readdirSync(options.dir)) if (file.endsWith(".webp") && !known.has(file)) rmSync(path.join(options.dir, file));
writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
