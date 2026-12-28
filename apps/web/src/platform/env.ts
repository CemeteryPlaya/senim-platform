import { z } from "zod";
import { missingCompanyFields } from "@/config/company";

const bool = z
  .enum(["true", "false", "1", "0", ""])
  .default("false")
  .transform((v) => v === "true" || v === "1");

/** Как `bool`, но без переменной (и с пустой) — включено; выключает только `false`/`0`. */
const boolOn = z
  .enum(["true", "false", "1", "0", ""])
  .default("true")
  .transform((v) => v !== "false" && v !== "0");

const optional = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

const base64Key = z
  .string()
  .refine((v) => Buffer.from(v, "base64").length === 32, "нужно 32 байта в base64");

/**
 * Секрет TOTP в base32 без «=» из 20 байт (32 символа A–Z, 2–7) — как его пишет `tools/standinit` и принимает identity
 * (SeedUsers); пусто — нет переменной.
 */
const totpSecret = optional.pipe(
  z
    .string()
    .regex(/^[A-Z2-7]{32}$/, "секрет TOTP: base32 без «=» из 20 байт — 32 символа A–Z и 2–7")
    .optional(),
);

/** Длительность как в Go-конфиге (`5m`, `90s`, `1m30s`) → миллисекунды; не длительность — null. */
export function parseDurationMs(value: string): number | null {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!m || value === "") return null;
  return ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1000;
}

/** Переменная-длительность: пусто — `def`; иначе в пределах [min, max] (как config.Loader.Duration в Go). Значение — мс. */
const duration = (def: string, min: string, max: string) =>
  optional.transform((v, ctx) => {
    const ms = parseDurationMs(v ?? def);
    const lo = parseDurationMs(min) ?? 0;
    const hi = parseDurationMs(max) ?? 0;
    if (ms === null || ms < lo || ms > hi) {
      ctx.addIssue({ code: "custom", message: `длительность вида 5m или 90s, от ${min} до ${max}` });
      return z.NEVER;
    }
    return ms;
  });

const APP_ENVS = ["dev", "staging", "prod"] as const;
type AppEnv = (typeof APP_ENVS)[number];

const base = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    /**
     * Контур (ТЗ п. 11): dev — моки, staging — песочница Freedom Pay, prod — пилот на manual-провайдере.
     * Пусто — dev, но в NODE_ENV=production контур задаётся явно (appEnvChecks): забытый APP_ENV не даёт тестовых платежей.
     */
    APP_ENV: optional.pipe(z.enum(APP_ENVS).optional()),
    DATABASE_URL: z.string().min(1),
    APP_URL: z.url().default("http://localhost:3100"),
    /** Пароль стенда (basic-auth всего сайта, src/proxy.ts): только вне APP_ENV=prod (standChecks). */
    STAND_ACCESS_PASSWORD: optional,
    /**
     * Открытый стенд: production-сборка с моком SMS без пароля стенда — решение владельца 26.11.2026 (показ тестировщикам по
     * ссылке). Только вне APP_ENV=prod и только без STAND_ACCESS_PASSWORD (standChecks).
     */
    STAND_OPEN: bool,
    /**
     * Свои секреты 2FA засеянных оператора и администратора стенда на VPS (спека 2026-12-07, 5.2.1; `stand.vars`): иначе
     * любой с доступом к репозиторию вошёл бы оператором открытого стенда. Обязательны при STAND_OPEN=true; без них (dev,
     * локальный стенд, e2e — STAND_OPEN не включён) сид берёт константы `src/seed/data.ts`. Только вне APP_ENV=prod (standChecks).
     */
    STAND_OPERATOR_TOTP_SECRET: totpSecret,
    STAND_ADMIN_TOTP_SECRET: totpSecret,
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    TRUST_PROXY: bool,

    PII_ENCRYPTION_KEY: optional.pipe(base64Key.optional()),
    PII_HASH_KEY: optional.pipe(base64Key.optional()),

    /** SMS о событиях сделки. Код входа отправляет identity — у него свой провайдер. */
    SMS_PROVIDER: z.enum(["mock", "smsc"]).default("mock"),
    SMSC_API_KEY: optional,
    /** Имя отправителя; пусто — имя по умолчанию из кабинета SMSC. */
    SMSC_SENDER: optional,
    SMSC_BASE_URL: optional.pipe(z.url().default("https://smsc.kz")),

    SIGNATURE_PROVIDER: z.enum(["mock", "sigex"]).default("mock"),
    SIGEX_BASE_URL: z
      .url()
      .default("https://sigex.kz:10443")
      .refine((v) => v.startsWith("https://"), "должен начинаться с https://"),
    /** Клиентский сертификат и ключ mTLS SIGEX — только пути; наличие и содержимое файлов проверяет checkSignatureConfig при старте. */
    SIGEX_TLS_CERT_FILE: optional,
    SIGEX_TLS_KEY_FILE: optional,
    /** Срок временного хранения документа в SIGEX после регистрации, сутки. */
    SIGEX_TEMP_STORAGE_DAYS: z.coerce.number().int().min(2).max(60).default(14),
    /** Сколько раз можно регистрировать документы одной сделки в SIGEX (оферта, акт и перерегистрации). */
    SIGEX_MAX_REGISTRATIONS_PER_DEAL: z.coerce.number().int().min(2).max(20).default(4),

    STORAGE_PROVIDER: z.enum(["local", "s3", "vercel-blob"]).default("local"),
    STORAGE_LOCAL_DIR: z.string().default("./storage"),
    FILE_URL_SECRET: optional,
    S3_ENDPOINT: optional,
    S3_REGION: optional,
    S3_BUCKET: optional,
    S3_ACCESS_KEY_ID: optional,
    S3_SECRET_ACCESS_KEY: optional,
    BLOB_READ_WRITE_TOKEN: optional,

    AI_ENABLED: bool,
    AI_PROVIDER: z.enum(["mock", "gateway"]).default("mock"),
    AI_GATEWAY_API_KEY: optional,
    AI_TEXT_MODEL: optional,
    AI_IMAGE_MODEL: optional,
    AI_MAX_VISUALIZATIONS_PER_REQUEST: z.coerce.number().int().min(0).default(3),
    AI_DAILY_BUDGET_USD: z.coerce.number().min(0).default(20),

    /** Платёжный провайдер новых сделок (ADR-009); по умолчанию — по APP_ENV (DEFAULT_PAYMENT_PROVIDER). */
    PAYMENT_PROVIDER: z.enum(["mock", "manual", "freedompay"]).optional(),
    FREEDOMPAY_API_URL: optional,
    FREEDOMPAY_MERCHANT_ID: optional,
    FREEDOMPAY_SECRET_KEY: optional,
    FREEDOMPAY_PAYOUT_SECRET_KEY: optional,

    /** Web push (VAPID): ключи выдаёт `npx web-push generate-vapid-keys`; без них push выключен, in-app работает. */
    VAPID_PUBLIC_KEY: optional,
    VAPID_PRIVATE_KEY: optional,
    VAPID_SUBJECT: optional,
    EMAIL_PROVIDER: z.enum(["mock"]).default("mock"),
    EMAIL_FROM: optional,
    GEOCODER_PROVIDER: z.enum(["mock"]).default("mock"),
    /** Радиус мягкой проверки GPS при сдаче, метры (ТЗ п. 7). */
    READY_GPS_RADIUS_M: z.coerce.number().int().min(50).max(5000).default(500),

    // Флаги Фазы 1 (platform/features.ts): по умолчанию всё вне Фазы 1 выключено. ИИ — AI_ENABLED.
    FEATURE_PRE_CONTRACT_FLOWS: bool,
    FEATURE_MATERIALS_CALCULATOR: bool,
    // Отзывы и портфолио сделок — в текущей фазе по решению владельца (17.11.2026, ADR-009): включены по умолчанию.
    FEATURE_REVIEWS: boolOn,
    FEATURE_DEAL_PORTFOLIO: boolOn,
    FEATURE_INSPIRATION: bool,
    FEATURE_PUBLIC_SHOWCASE: bool,
    FEATURE_EXECUTOR_HAND_SIGNS_ACT: bool,
    FEATURE_CLIENT_PHONE_CONSENT: bool,
    // Реестр субмерчантов для платёжного партнёра (ADR-017): до решения основателей об основании передачи — выключен.
    FEATURE_SUBMERCHANT_REGISTRY: bool,
    // «Мастер не заказывает» (ADR-023): до решения владельца — выключено, действует ADR-004.
    FEATURE_ONE_ROLE: bool,

    CRON_SECRET: optional,

    /** Платформа v2 (Go-сервисы за mesh): выключена по умолчанию; MESH_* нужны, когда v2 включён в контуре prod. */
    V2_ENABLED: bool,
    MESH_URL: optional,
    MESH_TLS_CERT_FILE: optional,
    MESH_TLS_KEY_FILE: optional,
    MESH_TLS_CA_FILE: optional,

    /** Свежесть второго фактора оператора перед действием с деньгами (повторный код), мс; по умолчанию 5 минут. */
    MFA_STEP_UP_WINDOW: duration("5m", "1m", "30m"),
  });

/** Переменные после разбора; APP_ENV — с контуром по умолчанию (dev), как его видят проверки и приложение. */
type RawEnv = Omit<z.output<typeof base>, "APP_ENV"> & { APP_ENV: AppEnv };
type Checks = {
  env: RawEnv;
  /** APP_ENV задан в окружении явно (а не взят по умолчанию). */
  appEnvExplicit: boolean;
  /** Переменная обязательна при условии `when`. */
  require: (key: keyof RawEnv, when: string) => void;
  issue: (key: keyof RawEnv | "COMPANY", message: string) => void;
  /** Пути пустых обязательных реквизитов организации (src/config/company.ts); в тестах подменяется. */
  missingCompany: () => string[];
};

const SECRETS = ["PII_ENCRYPTION_KEY", "PII_HASH_KEY", "FILE_URL_SECRET", "CRON_SECRET"] as const;

/**
 * Секреты в production и в контуре prod (пилот с реальными деньгами — даже если сервер собран не production-сборкой);
 * без доверенного прокси IP клиента неизвестен — лимиты кодов входа по IP не работают. В prod секрет ещё и не короче
 * 32 символов (ключи ПДн — ровно 32 байта, base64Key) и у каждого свой: утечка одного не открывает остальное.
 */
function productionChecks({ env, require, issue }: Checks) {
  const when = env.NODE_ENV === "production" ? "NODE_ENV=production" : env.APP_ENV === "prod" ? "APP_ENV=prod" : null;
  if (!when) return;
  for (const key of SECRETS) require(key, when);
  if (env.NODE_ENV === "production" && !env.TRUST_PROXY) issue("TRUST_PROXY", "в production должна быть true: без IP клиента не работают лимиты входа по IP");
  if (env.APP_ENV !== "prod") return;
  for (const key of ["FILE_URL_SECRET", "CRON_SECRET"] as const) {
    if (env[key] && env[key].length < 32) issue(key, "не короче 32 символов при APP_ENV=prod");
  }
  for (const [i, key] of SECRETS.entries()) {
    const same = SECRETS.slice(0, i).find((other) => env[key] && env[key] === env[other]);
    if (same) issue(key, `совпадает с ${same}: при APP_ENV=prod у каждого секрета своё значение`);
  }
}

/**
 * Пароль стенда закрывает basic-auth весь сайт стенда (src/proxy.ts, stand-gate): только вне prod — в prod переменная
 * запрещена (боевой сайт паролем не закрывают). За паролем /api/cron/run открыт без него — его закрывает CRON_SECRET.
 *
 * Ruling P5-3: production-сборка вне prod с моком SMS показывает код входа на экране — любой, кто открыл адрес, войдёт
 * любым человеком сида (и оператором). Такой стенд без пароля не стартует. Dev-сервер (NODE_ENV=development) — без
 * требования: он слушает только машину разработчика. Исключение — явный STAND_OPEN=true (решение владельца 26.11.2026):
 * стенд открыт всем, у кого есть адрес; операторов и администраторов по-прежнему закрывает 2FA.
 */
function standChecks({ env, require, issue }: Checks) {
  if (env.APP_ENV === "prod") {
    for (const key of ["STAND_OPERATOR_TOTP_SECRET", "STAND_ADMIN_TOTP_SECRET"] as const) {
      if (env[key]) issue(key, "запрещена при APP_ENV=prod: известный секрет 2FA — только для засеянных людей стенда");
    }
  }
  if (env.STAND_OPEN) {
    if (env.APP_ENV === "prod") issue("STAND_OPEN", "запрещена при APP_ENV=prod: открытым бывает только стенд");
    if (env.STAND_ACCESS_PASSWORD) issue("STAND_OPEN", "не задаётся вместе с STAND_ACCESS_PASSWORD: стенд либо открыт, либо за паролем");
    // Открытый стенд в интернете: без своих секретов сид взял бы секреты 2FA оператора и админа из репозитория.
    if (env.APP_ENV !== "prod") {
      for (const key of ["STAND_OPERATOR_TOTP_SECRET", "STAND_ADMIN_TOTP_SECRET"] as const) require(key, "STAND_OPEN=true: иначе секрет 2FA засеянного сотрудника — из репозитория");
    }
  }
  if (env.NODE_ENV === "production" && env.APP_ENV !== "prod" && env.SMS_PROVIDER === "mock" && !env.STAND_OPEN) {
    require("STAND_ACCESS_PASSWORD", "NODE_ENV=production и SMS_PROVIDER=mock: код входа виден на экране");
  }
  if (!env.STAND_ACCESS_PASSWORD) return;
  if (env.APP_ENV === "prod") {
    issue("STAND_ACCESS_PASSWORD", "запрещена при APP_ENV=prod: пароль стенда — только для dev и staging");
    return;
  }
  if (env.STAND_ACCESS_PASSWORD.length < 16) issue("STAND_ACCESS_PASSWORD", "не короче 16 символов: пароль закрывает стенд с данными");
  require("CRON_SECRET", "задан STAND_ACCESS_PASSWORD");
}

/**
 * Моки — по контуру, а не по сборке: при APP_ENV dev и staging разрешены (и в production-сборке стенда и e2e), при prod
 * запрещены — «код входа никуда не уходит», «подпись не проверяется» и «оплата подтверждается без денег».
 */
function mockChecks({ env, issue }: Checks) {
  if (env.APP_ENV !== "prod") return;
  for (const key of ["SMS_PROVIDER", "SIGNATURE_PROVIDER"] as const) {
    if (env[key] === "mock") issue(key, "mock запрещён при APP_ENV=prod");
  }
  if (resolvePaymentProvider(env) === "mock") issue("PAYMENT_PROVIDER", "mock запрещён при APP_ENV=prod");
}

function providerChecks({ env, require, issue }: Checks) {
  if (env.SMS_PROVIDER === "smsc") {
    require("SMSC_API_KEY", "SMS_PROVIDER=smsc");
    if (env.SMSC_API_KEY && /\s/.test(env.SMSC_API_KEY)) issue("SMSC_API_KEY", "ключ API SMSC.kz — без пробелов");
    if (env.SMSC_SENDER && !/^(?:[\x20-\x7e]{1,11}|\d{1,15})$/.test(env.SMSC_SENDER)) issue("SMSC_SENDER", "до 11 знаков латиницей или до 15 цифр");
    // По этому адресу уходят ключ и телефоны людей: в prod — только шифрованно.
    if (env.APP_ENV === "prod" && !/^https:\/\//i.test(env.SMSC_BASE_URL)) issue("SMSC_BASE_URL", "должен начинаться с https:// при APP_ENV=prod");
  }
  if (env.SIGNATURE_PROVIDER === "sigex") {
    for (const key of ["SIGEX_TLS_CERT_FILE", "SIGEX_TLS_KEY_FILE"] as const) require(key, "SIGNATURE_PROVIDER=sigex");
  }
  if (env.STORAGE_PROVIDER === "s3") {
    for (const key of ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) require(key, "STORAGE_PROVIDER=s3");
  }
  if (env.STORAGE_PROVIDER === "vercel-blob") require("BLOB_READ_WRITE_TOKEN", "STORAGE_PROVIDER=vercel-blob");
  if (env.AI_ENABLED && env.AI_PROVIDER === "gateway") {
    for (const key of ["AI_GATEWAY_API_KEY", "AI_TEXT_MODEL", "AI_IMAGE_MODEL"] as const) require(key, "AI_PROVIDER=gateway");
  }
}

/**
 * prod — пилот с реальными деньгами: моки запрещает mockChecks; freedompay — только staging (ADR-009, OPEN_QUESTIONS №41);
 * без реквизитов организации (подвал, оферта, политика — требования банка) боевой сайт не стартует.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

/**
 * Адрес боевого сайта: от него строятся robots.txt, sitemap.xml и ссылки `/d/<token>` в письмах. Забытая переменная дала бы
 * умолчание `http://localhost:3100` — карту сайта с localhost у обходчика и проверяющего банка.
 */
function prodAppUrlProblem(appUrl: string): string | null {
  // Неразбираемый адрес уже назвала схема (z.url()); superRefine zod 4 идёт и после её ошибки — не бросать TypeError.
  if (!URL.canParse(appUrl)) return null;
  const url = new URL(appUrl);
  if (LOCAL_HOSTS.has(url.hostname) || url.hostname.endsWith(".localhost")) return "обязательна при APP_ENV=prod: адрес боевого сайта, не localhost";
  if (url.protocol !== "https:") return "должен начинаться с https:// при APP_ENV=prod";
  return null;
}

function appEnvChecks({ env, appEnvExplicit, issue, missingCompany }: Checks) {
  if (env.NODE_ENV === "production" && !appEnvExplicit) issue("APP_ENV", "обязательна, когда NODE_ENV=production: dev, staging или prod");
  if (env.APP_ENV === "prod") {
    const missing = missingCompany();
    if (missing.length > 0) issue("COMPANY", `не заполнены реквизиты в src/config/company.ts: ${missing.join(", ")}`);
    const appUrlProblem = prodAppUrlProblem(env.APP_URL);
    if (appUrlProblem) issue("APP_URL", appUrlProblem);
  }
  if (env.PAYMENT_PROVIDER === "freedompay" && env.APP_ENV !== "staging") {
    issue("PAYMENT_PROVIDER", "freedompay разрешён только при APP_ENV=staging: схема без зачисления на счёт ТОО не подтверждена");
  }
}

function freedomPayChecks({ env, require }: Checks) {
  if (resolvePaymentProvider(env) !== "freedompay") return;
  for (const key of ["FREEDOMPAY_API_URL", "FREEDOMPAY_MERCHANT_ID", "FREEDOMPAY_SECRET_KEY"] as const) require(key, "PAYMENT_PROVIDER=freedompay");
}

function pushChecks({ env, require }: Checks) {
  if (!env.VAPID_PUBLIC_KEY && !env.VAPID_PRIVATE_KEY) return;
  for (const key of ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const) require(key, "задан один из ключей VAPID");
}

function meshChecks({ env, require, issue }: Checks) {
  if (!env.V2_ENABLED || env.APP_ENV === "dev") return;
  const when = `V2_ENABLED=true при APP_ENV=${env.APP_ENV}`;
  for (const key of ["MESH_URL", "MESH_TLS_CERT_FILE", "MESH_TLS_KEY_FILE", "MESH_TLS_CA_FILE"] as const) require(key, when);
  if (env.MESH_URL && !env.MESH_URL.startsWith("https://")) issue("MESH_URL", `должен начинаться с https://: mTLS обязателен при APP_ENV=${env.APP_ENV}`);
}

/** Провайдер по умолчанию для контура: dev — mock, staging — песочница, prod — ручной режим с банком. */
export const DEFAULT_PAYMENT_PROVIDER = { dev: "mock", staging: "freedompay", prod: "manual" } as const;

export type PaymentProviderName = NonNullable<RawEnv["PAYMENT_PROVIDER"]>;

export function resolvePaymentProvider(env: Pick<RawEnv, "APP_ENV" | "PAYMENT_PROVIDER">): PaymentProviderName {
  return env.PAYMENT_PROVIDER ?? DEFAULT_PAYMENT_PROVIDER[env.APP_ENV];
}

/** Условные обязательные переменные: каждая группа правил — своя функция, порядок сообщений прежний. */
const withAppEnv = (raw: z.output<typeof base>): RawEnv => ({ ...raw, APP_ENV: raw.APP_ENV ?? "dev" });

const schemaWith = (missingCompany: () => string[]) =>
  base
    .superRefine((raw, ctx) => {
      const env = withAppEnv(raw);
      const issue: Checks["issue"] = (key, message) => ctx.addIssue({ code: "custom", path: [key], message });
      const checks: Checks = { env, appEnvExplicit: raw.APP_ENV !== undefined, issue, missingCompany, require: (key, when) => !env[key] && issue(key, `обязательна, когда ${when}`) };
      for (const check of [productionChecks, standChecks, mockChecks, providerChecks, appEnvChecks, freedomPayChecks, pushChecks, meshChecks]) check(checks);
    })
    .transform(withAppEnv);

const schema = schemaWith(() => missingCompanyFields());

export type Env = z.output<typeof schema>;

let cached: Env | undefined;

/**
 * Проверка набора переменных; бросает Error со списком всех проблем. `missingCompany` — источник пустых реквизитов
 * (по умолчанию src/config/company.ts); тесты подставляют свой.
 */
export function parseEnv(source: Record<string, string | undefined>, missingCompany?: () => string[]): Env {
  const parsed = (missingCompany ? schemaWith(missingCompany) : schema).safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Некорректные переменные окружения:\n${issues}`);
  }
  return parsed.data;
}

/** Переменные окружения, проверенные один раз при первом обращении. */
export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Только для тестов: перечитать окружение после изменения process.env. */
export function resetEnvCache() {
  cached = undefined;
}
