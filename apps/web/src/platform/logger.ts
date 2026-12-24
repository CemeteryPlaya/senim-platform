type Level = "debug" | "info" | "warn" | "error";
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

// Значение не попадает в лог, если имя ключа содержит одно из этих слов (без учёта регистра):
// clientPhone, binIinEnc, messageText — тоже. Лучше скрыть лишнее, чем выдать ИИН или текст чата.
const SECRET_KEY_PARTS = [
  "iin",
  "bin",
  "phone",
  "code",
  "otp",
  "token",
  "password",
  "secret",
  "authorization",
  "cookie",
  "signature",
  "text",
  "body",
  "fullname",
  "address",
  "legalname",
  "comment",
  "report",
  "description",
  "position",
  "iban",
];
const SECRET_KEY = new RegExp(SECRET_KEY_PARTS.join("|"), "i");

// В тексте ошибки: IBAN (KZ + 18 знаков, можно группами по 4), 12 цифр подряд (ИИН/БИН) и телефоны
// (+7 700 123 45 67, 8(700)123-45-67, 87001234567). IBAN — первым: в нём бывает 12 цифр подряд.
const SENSITIVE_IN_TEXT = [
  /(?<![A-Z0-9])KZ\d{2}(?:\s?[A-Z0-9]{4}){4}(?![A-Z0-9])/gi,
  /(?<!\d)\d{12}(?!\d)/g,
  /(?<![\d+])(?:\+\s?\d{1,3}|[78])[\s\-()]*\d{3}[\s\-()]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/g,
];
const maskText = (text: string) => SENSITIVE_IN_TEXT.reduce((t, re) => t.replace(re, "[скрыто]"), text);

/** Ошибки Prisma несут в message аргументы запроса и ответ базы (ИИН, телефон, тексты) — их не пишем вовсе. */
const PRISMA_ERRORS_WITH_ARGS = new Set([
  "PrismaClientKnownRequestError",
  "PrismaClientValidationError",
  "PrismaClientUnknownRequestError",
  "PrismaClientRustPanicError",
]);
const prismaCode = (error: Error) => (error as Error & { code?: unknown }).code;

/** Только строки стека «at …»: первая строка стека повторяет message. */
const stackFrames = (stack: string | undefined) => stack?.split("\n").filter((l) => /^\s+at\s/.test(l)).join("\n");

const MAX_CAUSES = 3;

/**
 * Причина ошибки. У сетевого сбоя (`TypeError: fetch failed`) код вида ECONNREFUSED есть только в ней, поэтому он пишется явно.
 * Причина не Error (ответ чужого сервиса, строка базы) может нести персональные данные — её не пишем.
 */
function causeFields(cause: unknown, depth = 1): Record<string, unknown> | undefined {
  if (!(cause instanceof Error) || depth > MAX_CAUSES) return undefined;
  const { code } = cause as Error & { code?: unknown };
  const fields = { name: cause.name, code: typeof code === "string" || typeof code === "number" ? code : undefined };
  if (PRISMA_ERRORS_WITH_ARGS.has(cause.name)) return fields;
  return { ...fields, message: maskText(cause.message), cause: causeFields(cause.cause, depth + 1) };
}

function errorFields(error: Error): Record<string, unknown> {
  if (PRISMA_ERRORS_WITH_ARGS.has(error.name)) {
    const { meta } = error as Error & { meta?: { target?: unknown } };
    return { name: error.name, code: prismaCode(error), target: meta?.target, stack: stackFrames(error.stack) };
  }
  return { name: error.name, message: maskText(error.message), stack: error.stack && maskText(error.stack), cause: causeFields(error.cause) };
}

/**
 * Текст ошибки, который можно хранить (Job.lastError): у Prisma — только имя и код, у остальных —
 * message (или строка) с маской 12 цифр и телефонов. Те же правила, что у логгера.
 */
export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return maskText(String(error));
  if (PRISMA_ERRORS_WITH_ARGS.has(error.name)) {
    const code = prismaCode(error);
    return typeof code === "string" ? `${error.name} ${code}` : error.name;
  }
  return maskText(error.message);
}

const MAX_DEPTH = 5;

function redact(value: unknown, depth = 0): unknown {
  // Глубже ключи уже не проверяются — такое значение не пишем вовсе.
  if (depth > MAX_DEPTH) return "[скрыто]";
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Error) return errorFields(value);
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? "[скрыто]" : redact(v, depth + 1)]),
  );
}

function minLevel(): Level {
  const v = process.env.LOG_LEVEL;
  return v === "debug" || v === "info" || v === "warn" || v === "error" ? v : "info";
}

function write(level: Level, msg: string, fields: Record<string, unknown>) {
  if (order[level] < order[minLevel()]) return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...(redact(fields) as object) });
  // Единственное место в коде, где разрешён вывод в консоль.
  const out = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  out(line);
}

export type Logger = {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
};

function make(bound: Record<string, unknown>): Logger {
  return {
    debug: (m, f) => write("debug", m, { ...bound, ...f }),
    info: (m, f) => write("info", m, { ...bound, ...f }),
    warn: (m, f) => write("warn", m, { ...bound, ...f }),
    error: (m, f) => write("error", m, { ...bound, ...f }),
    child: (f) => make({ ...bound, ...f }),
  };
}

export const logger: Logger = make({});
