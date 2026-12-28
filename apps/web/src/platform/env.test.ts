import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";
import { featuresFrom } from "./features";

const piiKey = (byte: number) => Buffer.alloc(32, byte).toString("base64");
const KEY = piiKey(1);

/** Минимальное рабочее окружение production: пилот (APP_ENV=prod, manual), реальные SMS и ЭЦП. */
const production = {
  NODE_ENV: "production",
  APP_ENV: "prod",
  DATABASE_URL: "postgresql://x",
  APP_URL: "https://app.example.kz",
  PII_ENCRYPTION_KEY: KEY,
  PII_HASH_KEY: piiKey(2),
  FILE_URL_SECRET: "f".repeat(32),
  CRON_SECRET: "c".repeat(32),
  SMS_PROVIDER: "smsc",
  SMSC_API_KEY: "k",
  SIGNATURE_PROVIDER: "sigex",
  SIGEX_TLS_CERT_FILE: "/s/c",
  SIGEX_TLS_KEY_FILE: "/s/k",
  TRUST_PROXY: "true",
};

/** Стенд: production-сборка, контур dev, моки за паролем стенда. */
const standProduction = {
  ...production,
  APP_ENV: "dev",
  SMS_PROVIDER: "mock",
  SIGNATURE_PROVIDER: "mock",
  STAND_ACCESS_PASSWORD: "пароль-стенда-длинный",
};

/** Реквизиты заполнены: проверка prod их не замечает (иначе каждый prod-тест упёрся бы в пустой company.ts). */
const filledCompany = (): string[] => [];

function problems(source: Record<string, string>, missingCompany: () => string[] = filledCompany): string {
  try {
    parseEnv(source, missingCompany);
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

describe("env: флаги отзывов и портфолио сделок", () => {
  const dev = { DATABASE_URL: "postgresql://x" };

  it("без переменных отзывы и портфолио сделок включены", () => {
    const f = featuresFrom(parseEnv(dev));
    expect(f.reviews).toBe(true);
    expect(f.dealPortfolio).toBe(true);
  });

  it("FEATURE_REVIEWS=false и FEATURE_DEAL_PORTFOLIO=false выключают", () => {
    const f = featuresFrom(parseEnv({ ...dev, FEATURE_REVIEWS: "false", FEATURE_DEAL_PORTFOLIO: "0" }));
    expect(f.reviews).toBe(false);
    expect(f.dealPortfolio).toBe(false);
  });

  it("остальные флаги вне Фазы 1 по-прежнему выключены", () => {
    expect(featuresFrom(parseEnv(dev)).inspiration).toBe(false);
  });

  it("реестр субмерчантов (ADR-017) выключен по умолчанию, FEATURE_SUBMERCHANT_REGISTRY=true включает", () => {
    expect(featuresFrom(parseEnv(dev)).submerchantRegistry).toBe(false);
    expect(featuresFrom(parseEnv({ ...dev, FEATURE_SUBMERCHANT_REGISTRY: "true" })).submerchantRegistry).toBe(true);
  });

  it("«мастер не заказывает» (ADR-023) выключено до решения владельца, FEATURE_ONE_ROLE=true включает", () => {
    expect(featuresFrom(parseEnv(dev)).oneRole).toBe(false);
    expect(featuresFrom(parseEnv({ ...dev, FEATURE_ONE_ROLE: "true" })).oneRole).toBe(true);
  });
});

describe("env: production", () => {
  it("рабочее окружение без моков проходит", () => {
    expect(problems(production)).toBe("");
  });

  it("TRUST_PROXY=true обязательна: без IP клиента лимиты кодов входа держатся только на общем потолке", () => {
    expect(problems({ ...production, TRUST_PROXY: "" })).toMatch(/TRUST_PROXY/);
    expect(problems({ ...production, TRUST_PROXY: "false" })).toMatch(/TRUST_PROXY/);
    expect(problems({ ...standProduction, TRUST_PROXY: "false" })).toMatch(/TRUST_PROXY/);
    expect(problems({ ...production, NODE_ENV: "development", TRUST_PROXY: "false" })).toBe("");
  });

  it("при APP_ENV=prod запрещает мок SMS — с именем переменной", () => {
    expect(problems({ ...production, SMS_PROVIDER: "mock" })).toMatch(/SMS_PROVIDER: mock запрещён при APP_ENV=prod/);
  });

  it("при APP_ENV=prod адрес SMSC — только https://: по нему идут ключ и телефоны", () => {
    for (const url of ["http://sms.example", "HTTP://sms.example", "sms.example", "https:sms.example", "ftp://sms.example"]) {
      const message = problems({ ...production, SMSC_BASE_URL: url });
      expect(message).toMatch(/SMSC_BASE_URL: должен начинаться с https:\/\/ при APP_ENV=prod/);
      expect(message).not.toContain(url);
    }
    expect(problems({ ...production, SMSC_BASE_URL: "http://sms.example", APP_ENV: "staging", PAYMENT_PROVIDER: "manual" })).not.toMatch(/SMSC_BASE_URL/);
  });

  it.each(["FILE_URL_SECRET", "CRON_SECRET"])("при APP_ENV=prod %s короче 32 символов — ошибка с именем, без значения", (key) => {
    const short = "короткий-секрет-в-31-символ-xyz";
    expect(short).toHaveLength(31);
    const message = problems({ ...production, [key]: short });
    expect(message).toContain(`${key}: не короче 32 символов при APP_ENV=prod`);
    expect(message).not.toContain(short);
  });

  it.each([
    ["PII_HASH_KEY", "PII_ENCRYPTION_KEY"],
    ["FILE_URL_SECRET", "PII_HASH_KEY"],
    ["CRON_SECRET", "FILE_URL_SECRET"],
    ["CRON_SECRET", "PII_ENCRYPTION_KEY"],
  ] as const)("при APP_ENV=prod %s не совпадает с %s", (key, other) => {
    const message = problems({ ...production, [key]: production[other] });
    expect(message).toContain(`${key}: совпадает с ${other}`);
    expect(message).not.toContain(production[other]);
  });

  it("вне prod короткие и одинаковые секреты допустимы: стенд уже настроен с ними", () => {
    expect(problems({ ...standProduction, PII_HASH_KEY: KEY, FILE_URL_SECRET: "s", CRON_SECRET: "s" })).toBe("");
  });

  it("при APP_ENV=prod запрещает мок подписи — с именем переменной", () => {
    expect(problems({ ...production, SIGNATURE_PROVIDER: "mock" })).toMatch(/SIGNATURE_PROVIDER: mock запрещён при APP_ENV=prod/);
  });

  it.each(["dev", "staging"])("при APP_ENV=%s моки разрешены и в production-сборке (стенд, e2e)", (appEnv) => {
    const keys: Record<string, string> = appEnv === "staging" ? { PAYMENT_PROVIDER: "mock" } : {};
    expect(problems({ ...standProduction, APP_ENV: appEnv, ...keys })).toBe("");
  });

  it.each(["dev", "staging"])("APP_ENV=%s, production-сборка, мок SMS: без пароля стенда не стартует — с именем переменной", (appEnv) => {
    const keys: Record<string, string> = appEnv === "staging" ? { PAYMENT_PROVIDER: "mock" } : {};
    expect(problems({ ...standProduction, APP_ENV: appEnv, STAND_ACCESS_PASSWORD: "", ...keys })).toMatch(
      /STAND_ACCESS_PASSWORD: обязательна, когда NODE_ENV=production и SMS_PROVIDER=mock/,
    );
  });

  it("пароль стенда не нужен: настоящие SMS вне prod, dev-сервер с моком", () => {
    expect(problems({ ...standProduction, STAND_ACCESS_PASSWORD: "", SMS_PROVIDER: "smsc" })).toBe("");
    expect(problems({ ...standProduction, NODE_ENV: "development", STAND_ACCESS_PASSWORD: "" })).toBe("");
  });

  it("STAND_OPEN=true: production-стенд с моком SMS стартует без пароля; в prod и вместе с паролем — нет", () => {
    const totp = { STAND_OPERATOR_TOTP_SECRET: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", STAND_ADMIN_TOTP_SECRET: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567" };
    expect(problems({ ...standProduction, STAND_ACCESS_PASSWORD: "", STAND_OPEN: "true", ...totp })).toBe("");
    expect(problems({ ...standProduction, STAND_ACCESS_PASSWORD: "", STAND_OPEN: "false" })).toMatch(/STAND_ACCESS_PASSWORD: обязательна/);
    expect(problems({ ...standProduction, STAND_OPEN: "true" })).toMatch(/STAND_OPEN: не задаётся вместе с STAND_ACCESS_PASSWORD/);
    expect(problems({ ...production, STAND_OPEN: "true" })).toMatch(/STAND_OPEN: запрещена при APP_ENV=prod/);
  });

  it("стенд в production-сборке: пароль стенда — не короче 16 символов", () => {
    expect(problems({ ...standProduction, STAND_ACCESS_PASSWORD: "короткий-пароль" })).toMatch(/STAND_ACCESS_PASSWORD: не короче 16/);
    expect(problems({ ...standProduction, STAND_ACCESS_PASSWORD: "ровно-16-символ!" })).toBe("");
  });

  it("пароль стенда без CRON_SECRET — стенд не запускается", () => {
    expect(problems({ ...standProduction, CRON_SECRET: "" })).toMatch(/CRON_SECRET: обязательна, когда задан STAND_ACCESS_PASSWORD/);
  });

  it("пароль стенда при APP_ENV=prod запрещён — с именем переменной", () => {
    expect(problems({ ...production, STAND_ACCESS_PASSWORD: "пароль-стенда-длинный" })).toMatch(/STAND_ACCESS_PASSWORD: запрещена при APP_ENV=prod/);
  });

  it("DEMO_MODE больше не переменная: лишнее значение ни на что не влияет", () => {
    expect(problems({ ...production, DEMO_MODE: "true" })).toBe("");
    expect(problems({ ...production, DEMO_MODE: "true", SMS_PROVIDER: "mock" })).toMatch(/SMS_PROVIDER: mock запрещён при APP_ENV=prod/);
    expect(parseEnv({ ...production, DEMO_MODE: "true" }, filledCompany)).not.toHaveProperty("DEMO_MODE");
  });

  it("APP_ENV задаётся явно: забытый контур в production не превращается в dev с тестовыми платежами", () => {
    const withoutAppEnv = Object.fromEntries(Object.entries(production).filter(([key]) => key !== "APP_ENV"));
    expect(problems(withoutAppEnv)).toMatch(/APP_ENV: обязательна, когда NODE_ENV=production/);
    expect(problems({ ...production, NODE_ENV: "development", APP_ENV: "" })).not.toMatch(/APP_ENV/);
  });

  it("мок платежей: при APP_ENV=prod запрещён, при dev (явный и по умолчанию контура) разрешён", () => {
    expect(problems({ ...production, PAYMENT_PROVIDER: "mock" })).toMatch(/PAYMENT_PROVIDER: mock запрещён при APP_ENV=prod/);
    expect(problems({ ...production, APP_ENV: "dev" })).toBe("");
    expect(problems({ ...standProduction, PAYMENT_PROVIDER: "mock" })).toBe("");
  });
});

describe("env: реквизиты организации (src/config/company.ts)", () => {
  it("prod без реквизитов не стартует и называет файл и поля", () => {
    const message = problems(production, () => ["bin", "paymentPartner.name"]);
    expect(message).toContain("src/config/company.ts");
    expect(message).toContain("bin, paymentPartner.name");
  });

  it("prod с заполненными реквизитами — без замечаний", () => {
    expect(problems(production)).toBe("");
  });

  it("staging и dev реквизитов не требуют", () => {
    const empty = () => ["bin"];
    const staging = {
      ...production,
      APP_ENV: "staging",
      FREEDOMPAY_API_URL: "https://x",
      FREEDOMPAY_MERCHANT_ID: "m",
      FREEDOMPAY_SECRET_KEY: "k",
    };
    expect(problems(staging, empty)).not.toContain("company.ts");
    expect(problems({ DATABASE_URL: "postgresql://x" }, empty)).toBe("");
  });
});

describe("env: APP_URL при APP_ENV=prod (robots.txt, sitemap.xml, ссылки в письмах)", () => {
  const withoutAppUrl: Record<string, string> = { ...production };
  delete withoutAppUrl.APP_URL;

  it("не задан — сервер не стартует и называет переменную (умолчание — localhost)", () => {
    expect(problems(withoutAppUrl)).toContain("APP_URL: обязательна при APP_ENV=prod: адрес боевого сайта, не localhost");
  });

  it.each(["http://localhost:3100", "https://localhost", "https://127.0.0.1:8443", "https://[::1]", "https://web.localhost"])("%s — localhost запрещён", (url) => {
    expect(problems({ ...production, APP_URL: url })).toContain("APP_URL: обязательна при APP_ENV=prod: адрес боевого сайта, не localhost");
  });

  it("http-адрес — ошибка по APP_URL; https-адрес сайта проходит", () => {
    expect(problems({ ...production, APP_URL: "http://app.example.kz" })).toContain("APP_URL: должен начинаться с https:// при APP_ENV=prod");
    expect(problems(production)).toBe("");
  });

  it("адрес без схемы — ошибка называет APP_URL, а не TypeError", () => {
    expect(problems({ ...production, APP_URL: "app.example.kz" })).toContain("APP_URL: Invalid URL");
  });

  it("dev и staging — умолчание localhost допустимо", () => {
    expect(problems({ DATABASE_URL: "postgresql://x" })).toBe("");
    expect(problems({ ...standProduction, APP_URL: "http://localhost:3110" })).toBe("");
  });
});

describe("env: APP_ENV=prod без NODE_ENV=production", () => {
  it("секреты обязательны и при контуре prod", () => {
    const source = { DATABASE_URL: "postgresql://x", APP_URL: "https://app.example.kz", APP_ENV: "prod", SMS_PROVIDER: "smsc", SMSC_API_KEY: "k", SIGNATURE_PROVIDER: "sigex", SIGEX_TLS_CERT_FILE: "/s/c", SIGEX_TLS_KEY_FILE: "/s/k" };
    for (const key of ["PII_ENCRYPTION_KEY", "PII_HASH_KEY", "FILE_URL_SECRET", "CRON_SECRET"]) {
      expect(problems(source)).toContain(`${key}: обязательна, когда APP_ENV=prod`);
    }
    const { PII_ENCRYPTION_KEY, PII_HASH_KEY, FILE_URL_SECRET, CRON_SECRET } = production;
    expect(problems({ ...source, PII_ENCRYPTION_KEY, PII_HASH_KEY, FILE_URL_SECRET, CRON_SECRET })).toBe("");
  });
});

describe("env: SIGEX", () => {
  const sigex = { DATABASE_URL: "postgresql://x", SIGNATURE_PROVIDER: "sigex", SIGEX_TLS_CERT_FILE: "/s/c", SIGEX_TLS_KEY_FILE: "/s/k" };

  it("sigex requires cert and key paths", () => {
    expect(problems(sigex)).toBe("");
    expect(problems({ ...sigex, SIGEX_TLS_CERT_FILE: "" })).toContain("SIGEX_TLS_CERT_FILE: обязательна, когда SIGNATURE_PROVIDER=sigex");
    expect(problems({ ...sigex, SIGEX_TLS_KEY_FILE: "" })).toContain("SIGEX_TLS_KEY_FILE: обязательна, когда SIGNATURE_PROVIDER=sigex");
  });

  it("mock не требует файлов", () => {
    expect(problems({ DATABASE_URL: "postgresql://x" })).toBe("");
  });

  it("sigex base url must be https", () => {
    expect(problems({ ...sigex, SIGEX_BASE_URL: "http://sigex.kz:10443" })).toContain("SIGEX_BASE_URL");
  });

  it("defaults", () => {
    const e = parseEnv(sigex);
    expect(e.SIGEX_BASE_URL).toBe("https://sigex.kz:10443");
    expect(e.SIGEX_TEMP_STORAGE_DAYS).toBe(14);
    expect(e.SIGEX_MAX_REGISTRATIONS_PER_DEAL).toBe(4);
  });

  it("ranges", () => {
    expect(problems({ ...sigex, SIGEX_TEMP_STORAGE_DAYS: "1" })).toContain("SIGEX_TEMP_STORAGE_DAYS");
    expect(problems({ ...sigex, SIGEX_TEMP_STORAGE_DAYS: "61" })).toContain("SIGEX_TEMP_STORAGE_DAYS");
    expect(problems({ ...sigex, SIGEX_MAX_REGISTRATIONS_PER_DEAL: "1" })).toContain("SIGEX_MAX_REGISTRATIONS_PER_DEAL");
    expect(problems({ ...sigex, SIGEX_MAX_REGISTRATIONS_PER_DEAL: "21" })).toContain("SIGEX_MAX_REGISTRATIONS_PER_DEAL");
    expect(problems({ ...sigex, SIGEX_TEMP_STORAGE_DAYS: "2", SIGEX_MAX_REGISTRATIONS_PER_DEAL: "20" })).toBe("");
  });

  it("prod with sigex needs processors.signature", () => {
    const prod = { ...production, SIGEX_TLS_CERT_FILE: "/s/c", SIGEX_TLS_KEY_FILE: "/s/k" };
    expect(problems(prod, () => ["processors.signature"])).toContain("processors.signature");
    expect(problems(prod)).toBe("");
  });
});

describe("env: свои секреты 2FA засеянных оператора и админа стенда (STAND_*_TOTP_SECRET, спека VPS 5.2.1)", () => {
  const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"; // base32 без «=», 20 байт
  const stand = { NODE_ENV: "production", APP_ENV: "staging", DATABASE_URL: "postgresql://x", APP_URL: "https://stand.example.kz", PII_ENCRYPTION_KEY: KEY, PII_HASH_KEY: KEY, FILE_URL_SECRET: "s", CRON_SECRET: "c", TRUST_PROXY: "true", STAND_OPEN: "true", PAYMENT_PROVIDER: "mock" };

  const ADMIN_SECRET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const both = { STAND_OPERATOR_TOTP_SECRET: SECRET, STAND_ADMIN_TOTP_SECRET: ADMIN_SECRET };

  it("открытый стенд (STAND_OPEN=true) с обеими — стартует", () => {
    expect(problems({ ...stand, ...both })).toBe("");
  });

  it.each(["STAND_OPERATOR_TOTP_SECRET", "STAND_ADMIN_TOTP_SECRET"] as const)(
    "открытый стенд без %s — ошибка с её именем: иначе сид взял бы секрет 2FA из репозитория",
    (key) => {
      expect(problems({ ...stand, ...both, [key]: "" })).toMatch(new RegExp(`${key}: обязательна, когда STAND_OPEN=true`));
      expect(problems({ ...stand, ...both, [key]: "" })).not.toMatch(new RegExp(`${key === "STAND_ADMIN_TOTP_SECRET" ? "STAND_OPERATOR" : "STAND_ADMIN"}_TOTP_SECRET`));
    },
  );

  it("без STAND_OPEN необязательны (dev, локальный стенд, e2e — сид берёт константы)", () => {
    const closed = { ...stand, STAND_OPEN: "false", STAND_ACCESS_PASSWORD: "пароль-стенда-длинный" };
    expect(problems(closed)).toBe("");
    expect(problems({ DATABASE_URL: "postgresql://x" })).toBe("");
    const env = parseEnv(closed, filledCompany);
    expect([env.STAND_OPERATOR_TOTP_SECRET, env.STAND_ADMIN_TOTP_SECRET]).toEqual([undefined, undefined]);
  });

  it("base32 из 20 байт проходит", () => {
    const env = parseEnv({ ...stand, ...both }, filledCompany);
    expect(env).toMatchObject(both);
  });

  it.each(["STAND_OPERATOR_TOTP_SECRET", "STAND_ADMIN_TOTP_SECRET"])("%s не base32 или не той длины — ошибка с именем переменной", (key) => {
    for (const bad of ["JBSWY3DPEHPK3PXP1BSWY3DPEHPK3PXP", "jbswy3dpehpk3pxpjbswy3dpehpk3pxp", "JBSWY3DPEHPK3PXP", "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PX=", `${SECRET}AAAAAAAA`]) {
      expect(problems({ ...stand, ...both, [key]: bad })).toContain(`${key}: `);
    }
  });

  it.each(["STAND_OPERATOR_TOTP_SECRET", "STAND_ADMIN_TOTP_SECRET"])("%s при APP_ENV=prod запрещена — с именем переменной", (key) => {
    expect(problems({ ...production, [key]: SECRET })).toMatch(new RegExp(`${key}: запрещена при APP_ENV=prod`));
  });
});

describe("env: разработка", () => {
  it("моки без пароля стенда разрешены", () => {
    expect(problems({ DATABASE_URL: "postgresql://x" })).toBe("");
  });

  it("пароль стенда требует CRON_SECRET и длинный пароль и при разработке", () => {
    const stand = { DATABASE_URL: "postgresql://x", STAND_ACCESS_PASSWORD: "пароль-стенда-длинный" };
    expect(problems(stand)).toMatch(/CRON_SECRET/);
    expect(problems({ ...stand, CRON_SECRET: "c" })).toBe("");
    expect(problems({ ...stand, CRON_SECRET: "c", STAND_ACCESS_PASSWORD: "123" })).toMatch(/STAND_ACCESS_PASSWORD/);
  });
});

describe("env: обязательные переменные выбранных провайдеров", () => {
  const dev = { DATABASE_URL: "postgresql://x" };
  const lines = (source: Record<string, string>) =>
    problems(source)
      .split("\n")
      .slice(1)
      .map((l) => l.trim());

  it("SMSC.kz — ключ; имя отправителя и адрес необязательны (пусто — нет)", () => {
    expect(lines({ ...dev, SMS_PROVIDER: "smsc" })).toEqual(["SMSC_API_KEY: обязательна, когда SMS_PROVIDER=smsc"]);
    expect(parseEnv({ ...dev, SMS_PROVIDER: "smsc", SMSC_API_KEY: "k", SMSC_SENDER: "", SMSC_BASE_URL: "" })).toMatchObject({
      SMSC_API_KEY: "k",
      SMSC_SENDER: undefined,
      SMSC_BASE_URL: "https://smsc.kz",
    });
  });

  it.each([" k9f3b", "k9f3b ", "k9 f3b", "k9f3b\n"])("ключ SMSC с пробелом (%j) — ошибка с именем, без значения", (value) => {
    const message = problems({ ...dev, SMS_PROVIDER: "smsc", SMSC_API_KEY: value });
    expect(message).toMatch(/SMSC_API_KEY: .*без пробелов/);
    expect(message).not.toContain(value.trim());
  });

  it("имя отправителя SMSC: до 11 знаков латиницей или до 15 цифр", () => {
    const smsc = { ...dev, SMS_PROVIDER: "smsc", SMSC_API_KEY: "k" };
    for (const good of ["ARNA", "ARNA.kz 24h", "770012345678901"]) expect(problems({ ...smsc, SMSC_SENDER: good })).toBe("");
    for (const bad of ["ARNA Kitchen", "7700123456789012", "АРНА", "AR\tNA"]) {
      const message = problems({ ...smsc, SMSC_SENDER: bad });
      expect(message).toMatch(/SMSC_SENDER: до 11 знаков латиницей или до 15 цифр/);
      expect(message).not.toContain(bad);
    }
  });

  it("при SMS_PROVIDER=mock переменные SMSC не проверяются", () => {
    expect(problems({ ...dev, SMSC_API_KEY: "две части", SMSC_SENDER: "АРНА" })).toBe("");
  });

  it("S3 — все пять параметров; Vercel Blob — токен", () => {
    expect(lines({ ...dev, STORAGE_PROVIDER: "s3" })).toEqual(
      ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].map((k) => `${k}: обязательна, когда STORAGE_PROVIDER=s3`),
    );
    expect(lines({ ...dev, STORAGE_PROVIDER: "vercel-blob" })).toEqual(["BLOB_READ_WRITE_TOKEN: обязательна, когда STORAGE_PROVIDER=vercel-blob"]);
  });

  it("ИИ через шлюз — ключ и модели, но только когда ИИ включён", () => {
    expect(lines({ ...dev, AI_ENABLED: "true", AI_PROVIDER: "gateway" })).toEqual(
      ["AI_GATEWAY_API_KEY", "AI_TEXT_MODEL", "AI_IMAGE_MODEL"].map((k) => `${k}: обязательна, когда AI_PROVIDER=gateway`),
    );
    expect(problems({ ...dev, AI_PROVIDER: "gateway" })).toBe("");
  });

  it("production без секретов — по строке на каждый, в прежнем порядке", () => {
    expect(lines({ NODE_ENV: "production", APP_ENV: "prod", DATABASE_URL: "postgresql://x", APP_URL: "https://app.example.kz", TRUST_PROXY: "true", SMS_PROVIDER: "smsc", SMSC_API_KEY: "k", SIGNATURE_PROVIDER: "sigex", SIGEX_TLS_CERT_FILE: "/s/c", SIGEX_TLS_KEY_FILE: "/s/k" })).toEqual(
      ["PII_ENCRYPTION_KEY", "PII_HASH_KEY", "FILE_URL_SECRET", "CRON_SECRET"].map((k) => `${k}: обязательна, когда NODE_ENV=production`),
    );
  });
});


describe("env: контуры APP_ENV (ТЗ п. 11)", () => {
  const prod = { ...production, APP_ENV: "prod" };

  it("dev по умолчанию — провайдер mock", async () => {
    const { resolvePaymentProvider } = await import("./env");
    expect(resolvePaymentProvider(parseEnv({ DATABASE_URL: "postgresql://x" }))).toBe("mock");
  });

  it("prod без моков — провайдер manual", async () => {
    const { resolvePaymentProvider } = await import("./env");
    expect(problems(prod)).toBe("");
    expect(resolvePaymentProvider(parseEnv(prod, filledCompany))).toBe("manual");
  });

  it.each([
    ["STAND_ACCESS_PASSWORD", { STAND_ACCESS_PASSWORD: "пароль-стенда-длинный" }],
    ["SMS_PROVIDER", { SMS_PROVIDER: "mock" }],
    ["SIGNATURE_PROVIDER", { SIGNATURE_PROVIDER: "mock" }],
    ["PAYMENT_PROVIDER", { PAYMENT_PROVIDER: "mock" }],
  ])("prod запрещает %s (пароль стенда или мок)", (key, extra) => {
    expect(problems({ ...prod, ...extra })).toContain(`${key}:`);
  });

  it("freedompay запрещён вне staging, в том числе в prod", () => {
    expect(problems({ ...prod, PAYMENT_PROVIDER: "freedompay" })).toContain("только при APP_ENV=staging");
    expect(problems({ DATABASE_URL: "postgresql://x", PAYMENT_PROVIDER: "freedompay" })).toContain("только при APP_ENV=staging");
  });

  it("staging по умолчанию — песочница Freedom Pay, ей нужны ключи", () => {
    const message = problems({ DATABASE_URL: "postgresql://x", APP_ENV: "staging" });
    expect(message).toContain("FREEDOMPAY_MERCHANT_ID");
    expect(message).toContain("FREEDOMPAY_SECRET_KEY");
  });

  it("ключи VAPID задаются вместе", () => {
    expect(problems({ DATABASE_URL: "postgresql://x", VAPID_PUBLIC_KEY: "p" })).toContain("VAPID_PRIVATE_KEY");
  });
});

describe("v2: MESH_* и V2_ENABLED", () => {
  const minimal = { DATABASE_URL: "postgresql://x" };

  it("по умолчанию v2 выключен и MESH_* не нужны", () => {
    const e = parseEnv(minimal);
    expect(e.V2_ENABLED).toBe(false);
    expect(e.MESH_URL).toBeUndefined();
  });

  it("V2_ENABLED=true вне prod не требует MESH_*", () => {
    expect(parseEnv({ ...minimal, V2_ENABLED: "true" }).V2_ENABLED).toBe(true);
  });

  it("APP_ENV=prod и V2_ENABLED=true требуют все четыре MESH_*", () => {
    const msg = problems({ ...production, V2_ENABLED: "true" });
    for (const key of ["MESH_URL", "MESH_TLS_CERT_FILE", "MESH_TLS_KEY_FILE", "MESH_TLS_CA_FILE"]) expect(msg).toContain(key);
  });

  it("APP_ENV=prod с полным набором MESH_* проходит", () => {
    const full = {
      ...production,
      V2_ENABLED: "true",
      MESH_URL: "https://mesh:9443",
      MESH_TLS_CERT_FILE: "/c.pem",
      MESH_TLS_KEY_FILE: "/k.pem",
      MESH_TLS_CA_FILE: "/ca.pem",
    };
    expect(problems(full)).toBe("");
  });

  it("APP_ENV=prod без V2_ENABLED не требует MESH_*", () => {
    expect(problems(production)).toBe("");
  });

  it("APP_ENV=prod и http-адрес mesh — ошибка по MESH_URL", () => {
    const msg = problems({ ...production, V2_ENABLED: "true", MESH_URL: "http://mesh:9443", MESH_TLS_CERT_FILE: "/c", MESH_TLS_KEY_FILE: "/k", MESH_TLS_CA_FILE: "/ca" });
    expect(msg).toContain("MESH_URL");
    expect(msg).toContain("https://");
  });

  it("APP_ENV=staging без файла сертификата — ошибка", () => {
    const msg = problems({ DATABASE_URL: "postgresql://x", APP_ENV: "staging", V2_ENABLED: "true", MESH_URL: "https://mesh:9443", MESH_TLS_KEY_FILE: "/k", MESH_TLS_CA_FILE: "/ca" });
    expect(msg).toContain("MESH_TLS_CERT_FILE");
  });
});

describe("env: MFA_STEP_UP_WINDOW", () => {
  const dev = { DATABASE_URL: "postgresql://x" };

  it("по умолчанию 5 минут; пусто — тоже", () => {
    expect(parseEnv(dev).MFA_STEP_UP_WINDOW).toBe(5 * 60_000);
    expect(parseEnv({ ...dev, MFA_STEP_UP_WINDOW: "" }).MFA_STEP_UP_WINDOW).toBe(5 * 60_000);
  });

  it.each([
    ["1m", 60_000],
    ["90s", 90_000],
    ["2m30s", 150_000],
    ["30m", 30 * 60_000],
  ])("%s → %i мс", (value, ms) => {
    expect(parseEnv({ ...dev, MFA_STEP_UP_WINDOW: value }).MFA_STEP_UP_WINDOW).toBe(ms);
  });

  it.each(["59s", "31m", "1h", "5", "5 m", "five", "-5m"])("%s — ошибка с именем переменной", (value) => {
    expect(problems({ ...dev, MFA_STEP_UP_WINDOW: value })).toMatch(/MFA_STEP_UP_WINDOW: длительность/);
  });
});
