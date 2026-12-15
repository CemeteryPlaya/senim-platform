// Служебный замер веса JS страниц запущенного приложения. В рабочий код не импортируется.
// Запуск: node scripts/js-weight.mjs --base http://127.0.0.1:3112 [--password <пароль стенда>] [--cookie "<имя>=<значение>"] [/login /]
// Для каждой страницы: уникальные <script src>, размер с Accept-Encoding: gzip и без.

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const base = (argValue("--base") ?? "").replace(/\/+$/, "");
if (!base) {
  process.stderr.write('Укажите --base, например: node scripts/js-weight.mjs --base http://127.0.0.1:3112 [--password ...] [--cookie "имя=значение"] [/login /]' + "\n");
  process.exit(1);
}
const password = argValue("--password");
const cookie = argValue("--cookie");

// Страницы — позиционные аргументы (всё, что не флаг и не значение флага).
const flagsWithValue = new Set(["--base", "--password", "--cookie"]);
const pages = [];
for (let i = 2; i < process.argv.length; i++) {
  if (flagsWithValue.has(process.argv[i])) i++;
  else pages.push(process.argv[i]);
}
if (pages.length === 0) pages.push("/login", "/");

function headersFor(encoding) {
  const headers = { "accept-encoding": encoding };
  if (password) headers.authorization = `Basic ${Buffer.from(`stand:${password}`).toString("base64")}`;
  if (cookie) headers.cookie = cookie;
  return headers;
}

/** Размер тела на проводе: при gzip читаем сырые байты ответа (fetch распаковал бы их сам, поэтому берём content-length либо пересжимаем). */
async function bytesOf(url, encoding) {
  const res = await fetch(url, { headers: headersFor(encoding) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const body = Buffer.from(await res.arrayBuffer());
  if (encoding === "identity") return body.length;
  const declared = Number(res.headers.get("content-length"));
  if (res.headers.get("content-encoding") === "gzip" && declared > 0) return declared;
  // Сервер не сжал (или не сказал длину): считаем, как сжал бы gzip.
  const { gzipSync } = await import("node:zlib");
  return gzipSync(body).length;
}

async function main() {
  const kb = (n) => (n / 1024).toFixed(1);
  const rows = [];
  for (const page of pages) {
    const pageUrl = new URL(page, `${base}/`).toString();
    const res = await fetch(pageUrl, { headers: { ...headersFor("identity"), accept: "text/html" } });
    if (!res.ok) {
      process.stderr.write(`${page}: HTTP ${res.status}` + "\n");
      process.exitCode = 1;
      continue;
    }
    const html = await res.text();
    const srcs = new Set();
    for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) srcs.add(m[1].replace(/&amp;/g, "&"));
    let gzip = 0;
    let raw = 0;
    for (const src of srcs) {
      const url = new URL(src, pageUrl).toString();
      gzip += await bytesOf(url, "gzip");
      raw += await bytesOf(url, "identity");
    }
    rows.push({ page, files: srcs.size, gzip, raw });
  }

  const width = Math.max(8, ...rows.map((r) => r.page.length));
  process.stdout.write(`${"страница".padEnd(width)}  файлов  gzip КБ   raw КБ` + "\n");
  for (const r of rows) process.stdout.write(`${r.page.padEnd(width)}  ${String(r.files).padStart(6)}  ${kb(r.gzip).padStart(7)}  ${kb(r.raw).padStart(7)}` + "\n");
}

main().catch((error) => {
  process.stderr.write(`js-weight: ${error instanceof Error ? error.message : error}` + "\n");
  process.exit(1);
});
