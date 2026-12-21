import { readFileSync } from "node:fs";
import { env } from "@/platform/env";

type SigexTls = { cert: Buffer; key: Buffer };

let cached: SigexTls | undefined;

/** Читает файл по пути из переменной; ошибка называет переменную, путь и код (ENOENT, EACCES), но не содержимое. */
function readTlsFile(name: "SIGEX_TLS_CERT_FILE" | "SIGEX_TLS_KEY_FILE", path: string | undefined): Buffer {
  if (!path) throw new Error(`${name}: не задана`);
  let data: Buffer;
  try {
    data = readFileSync(path);
  } catch (e) {
    const code = e instanceof Error && "code" in e ? String(e.code) : "без кода";
    throw new Error(`${name}: файл ${path} не найден или не читается (${code})`);
  }
  if (data.length === 0) throw new Error(`${name}: файл ${path} пуст`);
  return data;
}

/** Сертификат и ключ mTLS SIGEX: файлы читаются один раз и кэшируются. */
export function sigexTls(): SigexTls {
  if (cached) return cached;
  const e = env();
  cached = {
    cert: readTlsFile("SIGEX_TLS_CERT_FILE", e.SIGEX_TLS_CERT_FILE),
    key: readTlsFile("SIGEX_TLS_KEY_FILE", e.SIGEX_TLS_KEY_FILE),
  };
  return cached;
}

/** Проверка при старте сервера: при SIGNATURE_PROVIDER=sigex файлы есть, не пусты и читаются; при моке — ничего. */
export function checkSignatureConfig(): void {
  if (env().SIGNATURE_PROVIDER !== "sigex") return;
  sigexTls();
}

/** Только для тестов: сбросить кэш прочитанных файлов. */
export function resetSigexTlsForTests(): void {
  cached = undefined;
}
