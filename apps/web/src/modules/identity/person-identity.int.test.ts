import { beforeEach, describe, expect, it, vi } from "vitest";
import { testIin } from "@/seed/kz-id";
import { ru } from "@/i18n/ru";
import { db } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { makeClient, makeUser } from "../../../test/factories";
import { freshBrowser } from "../../../test/factories/identity";
import { signInAs } from "../../../test/factories/session";
import { identityFake } from "../../../test/stubs/identity";
import { CLIENT_IDENTITY_MISSING, IDENTITY_REQUIRED, isPersonError, recordPersonIdentity, requirePersonIdentity } from "./person-identity";

vi.mock("next/headers", async () => (await import("../../../test/factories/identity")).nextHeadersMock);

beforeEach(() => freshBrowser());

const t = ru.identity.clientIdentity;
const IIN = testIin("850412", 4, 91);
const person = { fullName: "Иван Петров", iin: IIN };

async function errorOf(p: Promise<unknown>): Promise<AppError> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  if (!(e instanceof AppError)) throw new Error(`ожидалась AppError, получено: ${String(e)}`);
  return e;
}

/** Вошёл по SMS и назвал имя: ФИО и ИИН нет ни в проекции, ни в identity. */
async function smsClient() {
  const client = await makeUser("CLIENT", { identity: false });
  await signInAs(client);
  return client;
}

/** Код, текст, ошибки у полей и метка источника — всё, что увидит форма. */
const shape = (e: AppError) => ({ code: e.code, message: e.message, fieldErrors: e.details?.["fieldErrors"], source: e.details?.["source"] });

describe("личность через identity: проекция в User", () => {
  it("после записи в User — ФИО и последние 4 цифры ИИН; iinEnc и iinHash web не пишет", async () => {
    const client = await smsClient();
    await recordPersonIdentity(client, person);
    const row = await db.user.findUniqueOrThrow({ where: { id: client.id } });
    expect(row).toMatchObject({ fullName: "Иван Петров", iinLast4: IIN.slice(-4), iinEnc: null, iinHash: null });
  });

  it("в identity уходят сессия, ФИО, ИИН и ключ идемпотентности", async () => {
    const client = await smsClient();
    await recordPersonIdentity(client, person);
    const call = identityFake.calls.find((c) => c.method === "recordPerson");
    expect(call?.request).toMatchObject({ fullName: "Иван Петров", iin: IIN, sessionToken: expect.any(String), idempotencyKey: expect.any(String) });
  });

  it("обрыв связи после записи: повтор с тем же ключом, личность записана один раз", async () => {
    const client = await smsClient();
    identityFake.failNextAfterEffect();
    await recordPersonIdentity(client, person);
    const calls = identityFake.calls.filter((c) => c.method === "recordPerson").map((c) => (c.request as { idempotencyKey: string }).idempotencyKey);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toBe(calls[1]);
    expect(identityFake.auditEvents.filter((e) => e.action === "user.identity.recorded")).toHaveLength(1);
    expect(await db.user.findUniqueOrThrow({ where: { id: client.id } })).toMatchObject({ iinLast4: IIN.slice(-4) });
  });

  it("ФИО и ИИН уже в проекции — identity не зовётся, переданные данные не пишутся", async () => {
    const client = await makeClient();
    await recordPersonIdentity(client, person);
    expect(identityFake.calls.filter((c) => c.method === "recordPerson")).toHaveLength(0);
  });

  it("ФИО записано, ИИН нет — identity дополняет только ИИН, ФИО не меняется", async () => {
    const client = await smsClient();
    await db.user.update({ where: { id: client.id }, data: { fullName: "Иван Петров" } });
    await recordPersonIdentity(client, { fullName: "Иван Петров", iin: IIN });
    expect(await db.user.findUniqueOrThrow({ where: { id: client.id } })).toMatchObject({ fullName: "Иван Петров", iinLast4: IIN.slice(-4) });
  });
});

describe("отказы identity — у полей ФИО и ИИН, с меткой источника «person»", () => {
  it("iin_taken — у поля iin текстом iinTaken (под полем экран покажет ссылку в поддержку)", async () => {
    await recordPersonIdentity(await smsClient(), person);
    const err = await errorOf(recordPersonIdentity(await smsClient(), { fullName: "Пётр Иванов", iin: IIN }));
    expect(shape(err)).toEqual({ code: "CONFLICT", message: t.iinTaken, fieldErrors: { iin: [t.iinTaken] }, source: "person" });
    expect(isPersonError(err)).toBe(true);
  });

  it("person_already_recorded (identity знает ИИН, проекция отстала) — у поля iin текстом alreadySet", async () => {
    const client = await smsClient();
    await recordPersonIdentity(client, person);
    await db.user.update({ where: { id: client.id }, data: { iinLast4: null } });
    const err = await errorOf(recordPersonIdentity(client, { fullName: "Иван Петров", iin: testIin("900101", 3, 62) }));
    expect(shape(err)).toEqual({ code: "CONFLICT", message: t.alreadySet, fieldErrors: { iin: [t.alreadySet] }, source: "person" });
  });

  it("person_too_many_attempts — RATE_LIMITED у поля iin: пять попыток в час, шестая — отказ", async () => {
    await recordPersonIdentity(await smsClient(), person);
    const prober = await smsClient();
    for (let i = 0; i < 5; i++) expect((await errorOf(recordPersonIdentity(prober, person))).code).toBe("CONFLICT");
    const err = await errorOf(recordPersonIdentity(prober, person));
    expect(shape(err)).toEqual({ code: "RATE_LIMITED", message: t.tooMany, fieldErrors: { iin: [t.tooMany] }, source: "person" });
  });

  it("iin_invalid и full_name_invalid — VALIDATION у полей iin и fullName", async () => {
    const client = await smsClient();
    const iin = await errorOf(recordPersonIdentity(client, { ...person, iin: "123" }));
    expect(shape(iin)).toEqual({ code: "VALIDATION", message: t.iinInvalid, fieldErrors: { iin: [t.iinInvalid] }, source: "person" });
    const name = await errorOf(recordPersonIdentity(client, { ...person, fullName: "Иван" }));
    expect(shape(name)).toEqual({ code: "VALIDATION", message: t.fullNameInvalid, fieldErrors: { fullName: [t.fullNameInvalid] }, source: "person" });
  });
});

describe("requirePersonIdentity — в транзакции вызывающего, отказ задаёт вызывающий", () => {
  const required = (userId: string, refusal = IDENTITY_REQUIRED) => errorOf(db.$transaction((tx) => requirePersonIdentity(tx, userId, refusal)));

  it("ФИО и ИИН есть — без отказа", async () => {
    const client = await makeClient();
    await expect(db.$transaction((tx) => requirePersonIdentity(tx, client.id, IDENTITY_REQUIRED))).resolves.toBeUndefined();
  });

  it("IDENTITY_REQUIRED: нет ни ФИО, ни ИИН — VALIDATION, оба поля, машинная причина и метка «person»", async () => {
    const client = await makeUser("CLIENT", { identity: false });
    const err = await required(client.id);
    expect(shape(err)).toEqual({ code: "VALIDATION", message: t.required, fieldErrors: { fullName: [t.fullNameRequired], iin: [t.iinRequired] }, source: "person" });
    expect(err.details?.["reason"]).toBe("IDENTITY_REQUIRED");
    expect(isPersonError(err)).toBe(true);
  });

  it("IDENTITY_REQUIRED при записанном ФИО — только поле iin", async () => {
    const client = await makeUser("CLIENT", { identity: false });
    await db.user.update({ where: { id: client.id }, data: { fullName: "Иван Петров" } });
    expect((await required(client.id)).details?.["fieldErrors"]).toEqual({ iin: [t.iinRequired] });
  });

  it("CLIENT_IDENTITY_MISSING (мастер принимает цену покупателя без данных) — CONFLICT с текстом мастеру, без полей", async () => {
    const client = await makeUser("CLIENT", { identity: false });
    const err = await required(client.id, CLIENT_IDENTITY_MISSING);
    expect([err.code, err.message, err.details?.["reason"], err.details?.["fieldErrors"]]).toEqual(["CONFLICT", t.clientMissing, "CLIENT_IDENTITY_MISSING", undefined]);
  });
});
