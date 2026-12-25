import { afterEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { errorMessage, logger } from "./logger";

/** Что ушло в консоль одной строкой JSON. */
function logged(fields: Record<string, unknown>): Record<string, unknown> {
  const out = vi.spyOn(console, "log").mockImplementation(() => {});
  logger.info("проверка", fields);
  const line = out.mock.calls[0]?.[0];
  if (typeof line !== "string") throw new Error("логгер ничего не записал");
  return JSON.parse(line) as Record<string, unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logger: скрытие персональных данных", () => {
  it.each([
    "phone",
    "clientPhone",
    "PHONE_NUMBER",
    "iin",
    "binIinEnc",
    "iinEnc",
    "code",
    "otpCode",
    "token",
    "accessToken",
    "password",
    "secret",
    "webhookSecret",
    "authorization",
    "cookie",
    "signature",
    "text",
    "messageText",
    "body",
    "fullName",
    "address",
    "legalName",
    "comment",
    "report",
    "description",
    "position",
    "iban",
    "payoutIban",
    "ibanEnc",
  ])("значение ключа %s не попадает в лог", (key) => {
    const line = logged({ [key]: "+77001234567" });
    expect(line[key]).toBe("[скрыто]");
    expect(JSON.stringify(line)).not.toContain("+77001234567");
  });

  it("скрывает и во вложенных объектах и массивах", () => {
    const line = logged({ deal: { client: { fullName: "Иванов Иван" } }, items: [{ address: "ул. Абая, 1" }] });
    expect(JSON.stringify(line)).not.toMatch(/Иванов|Абая/);
  });

  it("ошибка Prisma с данными запроса: только имя, код и поля индекса — без message и стека с message", () => {
    const known = new Prisma.PrismaClientKnownRequestError("Unique constraint failed: iinHash = 900101300123, phone +77001234567", {
      code: "P2002",
      clientVersion: "7",
      meta: { target: ["iinHash"], modelName: "User" },
    });
    const line = logged({ error: known });
    expect(line.error).toMatchObject({ name: "PrismaClientKnownRequestError", code: "P2002", target: ["iinHash"] });
    expect(JSON.stringify(line)).not.toMatch(/900101300123|7001234567|Unique constraint/);
  });

  it("ошибка разбора запроса Prisma — только имя", () => {
    const invalid = new Prisma.PrismaClientValidationError("Argument `phone`: +77001234567 is invalid", { clientVersion: "7" });
    const second = logged({ error: invalid });
    expect(second.error).toMatchObject({ name: "PrismaClientValidationError" });
    expect(JSON.stringify(second)).not.toMatch(/7001234567|Argument/);
  });

  it("в message и стеке обычной ошибки скрыты 12 цифр подряд и телефоны", () => {
    const line = logged({ error: new Error("ИИН 900101300123 занят, звоните +7 (700) 123-45-67 или 87011234567; заявка 42") });
    const text = JSON.stringify(line);
    expect(text).not.toMatch(/900101300123|123-45-67|87011234567/);
    expect((line.error as { message: string }).message).toMatch(/заявка 42$/);
  });

  it("в тексте ошибки скрыт IBAN — слитно и группами по 4", () => {
    const line = logged({ error: new Error("IBAN KZ86125KZT5004100100 отклонён; повтор KZ86 125K ZT50 0410 0100, kz86125kzt5004100100; заявка 42") });
    const text = JSON.stringify(line);
    expect(text).not.toMatch(/125KZT|125K ZT50|125kzt|4100100|0410 0100/i);
    expect((line.error as { message: string }).message).toMatch(/заявка 42$/);
    expect(errorMessage("IBAN KZ86125KZT5004100100")).toBe("IBAN [скрыто]");
  });

  it("причина ошибки (cause) — имя, код и сообщение с той же маской", () => {
    const cause = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:443, звонил +7 700 123 45 67, ИИН 900101300123"), { code: "ECONNREFUSED" });
    const line = logged({ error: new TypeError("fetch failed", { cause }) });
    expect(line.error).toMatchObject({ name: "TypeError", message: "fetch failed" });
    expect((line.error as { cause: unknown }).cause).toEqual({
      name: "Error",
      code: "ECONNREFUSED",
      message: "connect ECONNREFUSED 10.0.0.5:443, звонил [скрыто], ИИН [скрыто]",
    });
  });

  it("причина — ошибка Prisma: только имя и код", () => {
    const prisma = new Prisma.PrismaClientKnownRequestError("Unique constraint failed: phone +77001234567", { code: "P2002", clientVersion: "7" });
    const line = logged({ error: new Error("не сохранили", { cause: prisma }) });
    expect((line.error as { cause: unknown }).cause).toEqual({ name: "PrismaClientKnownRequestError", code: "P2002" });
  });

  it("у ошибки Prisma причина не пишется: в ней те же данные запроса", () => {
    const prisma = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "7" });
    prisma.cause = new Error("Key (email)=(ivanov@example.kz) already exists");
    const line = logged({ error: prisma });
    expect(line.error).not.toHaveProperty("cause");
    expect(JSON.stringify(line)).not.toMatch(/ivanov|already exists/);
  });

  it("причины — не глубже трёх, в том числе по кругу", () => {
    const loop = new Error("по кругу");
    loop.cause = loop;
    expect(JSON.stringify(logged({ error: loop })).match(/"cause"/g)).toHaveLength(3);
  });

  it("причина не Error (ответ чужого сервиса) не пишется", () => {
    const line = logged({ error: new Error("отказ банка", { cause: { fullName: "Иванов Иван" } }) });
    expect(line.error).not.toHaveProperty("cause");
    expect(JSON.stringify(line)).not.toMatch(/Иванов/);
  });

  it("глубже пяти уровней — «[скрыто]», а не сырой объект", () => {
    const deep = { a: { b: { c: { d: { e: { f: { g: { phone: "+77001234567", note: "87001234567" } } } } } } } };
    const text = JSON.stringify(logged(deep));
    expect(text).toContain("[скрыто]");
    expect(text).not.toMatch(/7001234567/);
  });

  it("служебные поля остаются как есть", () => {
    expect(logged({ dealId: "d1", fileId: "f1", reason: "timeout" })).toMatchObject({ dealId: "d1", fileId: "f1", reason: "timeout" });
  });
});

describe("errorMessage: текст ошибки для хранения (Job.lastError)", () => {
  it("обычная ошибка — message с маской 12 цифр и телефонов", () => {
    expect(errorMessage(new Error("ИИН 900101300123, звоните +7 (700) 123-45-67; заявка 42"))).toBe("ИИН [скрыто], звоните [скрыто]; заявка 42");
  });

  it("ошибка Prisma — только имя и код", () => {
    const known = new Prisma.PrismaClientKnownRequestError("Unique constraint failed: phone +77001234567", { code: "P2002", clientVersion: "7" });
    expect(errorMessage(known)).toBe("PrismaClientKnownRequestError P2002");
    expect(errorMessage(new Prisma.PrismaClientValidationError("Argument `phone`: +77001234567", { clientVersion: "7" }))).toBe("PrismaClientValidationError");
  });

  it("не Error — строка с той же маской", () => {
    expect(errorMessage("телефон 87001234567")).toBe("телефон [скрыто]");
  });
});
