// Ручная проверка SIGEX на живом сервисе: npm run --silent sigex:smoke. Каждый запуск тратит 1 регистрацию из квоты.
// Переменные читаются прямо из process.env (полный набор приложения не нужен):
//   SIGEX_TLS_CERT_FILE, SIGEX_TLS_KEY_FILE — пути к mTLS-сертификату и ключу;
//   SIGEX_TEMP_STORAGE_DAYS — срок хранения после регистрации, по умолчанию 14;
//   SIGEX_BASE_URL — по умолчанию https://sigex.kz:10443.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb } from "pdf-lib";
// Глубокий импорт намеренно: index.ts модуля тянет server-only, а скрипту нужен только клиент SIGEX.
/* eslint-disable no-restricted-imports */
import { createSigexClient, httpsTransport, SigexError, type SigexOperation } from "../src/modules/documents/providers/sigex-client";
import { iinOf, subjectName } from "../src/modules/documents/providers/sigex-dn";
/* eslint-enable no-restricted-imports */
import { errorMessage } from "@/platform/logger";

const OPERATION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const DOCUMENT_ID_RE = /^[A-Za-z0-9]{1,64}$/;
const DEFAULT_BASE_URL = "https://sigex.kz:10443";
const DEFAULT_DAYS = 14;
const DAY_MS = 86_400_000;
const CALL_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 3_000;
const QR_FILE = "sigex-smoke-qr.png";
const FONT_FILE = path.join(process.cwd(), "src", "modules", "documents", "fonts", "Tinos-Regular.ttf");
const TITLE = "Проверка подписи ARNA";

const out = (line = "") => process.stdout.write(`${line}\n`);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const signal = () => AbortSignal.timeout(CALL_TIMEOUT_MS);
const last4 = (s: string) => `…${s.slice(-4)}`;
const fits = (re: RegExp, s: string) => (re.test(s) ? "подходит" : "НЕ ПОДХОДИТ");

class Fatal extends Error {}

function describeError(e: unknown): string {
  if (e instanceof SigexError) {
    // Текст SIGEX может содержать ИИН — только через errorMessage.
    return `SigexError kind=${e.kind}` + (e.sigexMessage !== undefined ? `, текст SIGEX: ${errorMessage(e.sigexMessage)}` : "") + (e.requestId ? `, requestID=${e.requestId}` : "");
  }
  return errorMessage(e);
}

function readConfig() {
  const cert = process.env.SIGEX_TLS_CERT_FILE?.trim();
  const key = process.env.SIGEX_TLS_KEY_FILE?.trim();
  const missing = [cert ? "" : "SIGEX_TLS_CERT_FILE", key ? "" : "SIGEX_TLS_KEY_FILE"].filter(Boolean);
  if (!cert || !key) throw new Fatal(`Не заданы переменные: ${missing.join(", ")}. Запрос к SIGEX не отправлялся.`);
  const rawDays = process.env.SIGEX_TEMP_STORAGE_DAYS?.trim();
  const days = rawDays ? Number(rawDays) : DEFAULT_DAYS;
  if (!Number.isInteger(days) || days < 1) throw new Fatal("SIGEX_TEMP_STORAGE_DAYS должна быть целым числом дней, не меньше 1.");
  return { cert, key, days, baseUrl: process.env.SIGEX_BASE_URL?.trim() || DEFAULT_BASE_URL };
}

async function readFileNamed(name: string, file: string): Promise<Buffer> {
  try {
    return await readFile(file);
  } catch {
    throw new Fatal(`Не удалось прочитать файл из ${name} (${file}).`);
  }
}

async function buildPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(await readFile(FONT_FILE), { subset: false }); // subset: true ломает кириллицу (составные глифы Tinos), как в pdf/render.ts
  const page = doc.addPage([595, 842]);
  page.drawText(TITLE, { x: 56, y: 760, size: 22, font, color: rgb(0, 0, 0) });
  page.drawText("Документ создан для ручной проверки подписи через eGov Mobile.", { x: 56, y: 720, size: 12, font, color: rgb(0, 0, 0) });
  page.drawText(`Дата: ${new Date().toISOString()}`, { x: 56, y: 700, size: 12, font, color: rgb(0, 0, 0) });
  return doc.save();
}

async function main(): Promise<number> {
  out("Тратит 1 регистрацию из квоты SIGEX");
  const cfg = readConfig();
  const cert = await readFileNamed("SIGEX_TLS_CERT_FILE", cfg.cert);
  const key = await readFileNamed("SIGEX_TLS_KEY_FILE", cfg.key);
  const pdf = await buildPdf();
  const tempStorageMs = cfg.days * DAY_MS;

  out("План:");
  out(`  адрес SIGEX: ${cfg.baseUrl}`);
  out(`  срок хранения: ${cfg.days} дн. (${tempStorageMs} мс)`);
  out(`  PDF: «${TITLE}», ${pdf.length} байт`);
  out(`  QR будет записан в: ${path.resolve(QR_FILE)}`);

  const sigex = createSigexClient(httpsTransport({ baseUrl: cfg.baseUrl, cert, key }));

  out("1. register");
  let sigexDocumentId: string;
  try {
    ({ sigexDocumentId } = await sigex.register({ title: TITLE, description: TITLE, tempStorageMs }, signal()));
  } catch (e) {
    out(`   ОШИБКА: ${describeError(e)}`);
    if (e instanceof SigexError && e.kind === "rejected") out(`   Срок ${cfg.days} дн. (или иное поле register) отвергнут SIGEX.`);
    return 1;
  }
  out(`   sigexDocumentId: ${sigexDocumentId} (грамматика ^[A-Za-z0-9]{1,64}$: ${fits(DOCUMENT_ID_RE, sigexDocumentId)})`);
  out(`   срок ${cfg.days} дн. принят`);

  out("2. uploadData");
  const first = await sigex.uploadData({ sigexDocumentId, pdf }, signal()).catch((e: unknown) => {
    out(`   ОШИБКА: ${describeError(e)}`);
    return undefined;
  });
  if (!first) return 1;
  out(`   sha256: ${first.sha256}`);
  const local = createHash("sha256").update(pdf).digest("hex");
  out(first.sha256 === local ? "   sha256 совпал с локальным" : `   НЕ совпал: локальный ${local}`);

  out("3. повторный uploadData");
  try {
    const again = await sigex.uploadData({ sigexDocumentId, pdf }, signal());
    out(`   повтор принят; sha256 ${again.sha256 === first.sha256 ? "совпал" : "НЕ совпал"}`);
  } catch (e) {
    out(`   повтор не принят: ${describeError(e)}`);
  }

  out("4. startEgovQr");
  let qr: Awaited<ReturnType<typeof sigex.startEgovQr>>;
  try {
    qr = await sigex.startEgovQr({ sigexDocumentId, description: TITLE }, signal());
  } catch (e) {
    out(`   ОШИБКА: ${describeError(e)}`);
    return 1;
  }
  const qrPath = path.resolve(QR_FILE);
  await writeFile(qrPath, Buffer.from(qr.qrPng.replace(/^data:image\/png;base64,/, ""), "base64"));
  out(`   QR записан: ${qrPath}`);
  out(`   mobileLink: ${qr.mobileLink}`);
  out(`   operationId: ${qr.operationId} (грамматика ^[A-Za-z0-9_-]{1,128}$: ${fits(OPERATION_ID_RE, qr.operationId)})`);
  out(`   expiresAt: ${qr.expiresAt.toISOString()}`);

  out("5. опрос operation (раз в 3 с; подпишите в eGov Mobile)");
  let result: SigexOperation = { status: "pending" };
  let shown = "";
  while (Date.now() < qr.expiresAt.getTime()) {
    try {
      result = await sigex.operation({ sigexDocumentId, operationId: qr.operationId }, signal());
    } catch (e) {
      out(`   ОШИБКА опроса: ${describeError(e)}`);
      if (e instanceof SigexError && e.kind === "rejected") return 1;
    }
    const line = JSON.stringify(result);
    if (line !== shown) {
      out(`   ${new Date().toISOString()} ${line}`);
      shown = line;
    }
    if (result.status !== "pending") break;
    await sleep(POLL_INTERVAL_MS);
  }
  if (result.status !== "signed") {
    out(result.status === "failed" ? `Подпись не получена: ${result.reason}` : "Срок операции истёк, подписи нет.");
    return 1;
  }

  out("6. signatures и cms");
  try {
    const list = await sigex.signatures({ sigexDocumentId }, signal());
    const item = list.find((s) => s.signId === result.signId) ?? list[list.length - 1];
    out(`   подписей: ${list.length}`);
    if (!item) {
      out("   подписи в списке нет");
      return 1;
    }
    const cms = await sigex.cms({ sigexDocumentId, signId: item.signId }, signal());
    out(`   cms: ${cms.length} символов (содержимое не печатается)`);
    const iin = iinOf(item.userId);
    out("Итог:");
    out(`  ИИН: ${iin ? last4(iin) : "не распознан в userId"}`);
    out(`  subjectName: ${subjectName(item.subjectStructure)}`);
    out(`  сертификат: ${new Date(item.from).toISOString()} .. ${new Date(item.until).toISOString()}`);
    out(`  TSP: ${item.tsp ? new Date(item.tsp.timeStamp).toISOString() : "нет"}`);
    out(`  OCSP: ${item.ocsp ? item.ocsp.certStatus : "нет"}`);
  } catch (e) {
    out(`   ОШИБКА: ${describeError(e)}`);
    return 1;
  }
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    out(e instanceof Fatal ? e.message : `Сбой: ${errorMessage(e)}`);
    process.exitCode = 1;
  },
);
