import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/gen/senim/identity/v1/identity_pb";
import type { CurrentUser } from "@/modules/identity";
import { encryptPii } from "@/platform/crypto";
import { db } from "@/platform/db";
import { logger } from "@/platform/logger";
import { makeClient, makeExecutor, makeOperator } from "../../../test/factories";
import { freshBrowser, setEnv } from "../../../test/factories/identity";
import { mirrorUser, signInAs } from "../../../test/factories/session";
import { identityFake } from "../../../test/stubs/identity";
import { readXlsx } from "../../../test/xlsx";
import { buildSubmerchantsXlsx, listSubmerchants, SUBMERCHANT_SHEET } from "./submerchants";

vi.mock("next/headers", async () => (await import("../../../test/factories/identity")).nextHeadersMock);

const IBAN = "KZ86125KZT5004100100";

beforeEach(() => {
  freshBrowser();
  setEnv({ FEATURE_SUBMERCHANT_REGISTRY: "true" });
});
afterEach(() => {
  setEnv({ FEATURE_SUBMERCHANT_REGISTRY: undefined });
  vi.restoreAllMocks();
});

type MasterOpts = {
  status?: "PENDING" | "APPROVED" | "REJECTED";
  kyc?: "PENDING" | "VERIFIED" | "REJECTED";
  blocked?: boolean;
  iban?: boolean;
  email?: boolean;
  legalName?: string;
  /** Что знает identity: всё (по умолчанию), человека без стороны (`noParty`) или ничего (`none`). */
  identity?: "full" | "noParty" | "none";
};

/** Мастер в базе web и в подделке identity: по умолчанию одобрен, документы проверены, есть счёт и подтверждённая почта. */
async function master(opts: MasterOpts = {}) {
  const m = await makeExecutor({ status: opts.status ?? "APPROVED", ...(opts.legalName ? { legalName: opts.legalName } : {}) });
  const withIban = opts.iban ?? true;
  await db.executorProfile.update({
    where: { userId: m.id },
    data: { kycStatus: opts.kyc ?? "VERIFIED", ...(withIban ? { payoutIbanEnc: encryptPii(IBAN), payoutIbanLast4: IBAN.slice(-4) } : {}) },
  });
  const email = `m${m.phone.slice(-4)}@example.kz`;
  await db.user.update({
    where: { id: m.id },
    data: { ...(opts.email === false ? {} : { email, emailVerifiedAt: new Date() }), ...(opts.blocked ? { blockedAt: new Date() } : {}) },
  });
  if ((opts.identity ?? "full") === "full") await mirrorUser(m.id);
  if (opts.identity === "noParty") identityFake.addUser({ id: m.id, phone: m.phone, defaultRole: Role.EXECUTOR, roles: [Role.EXECUTOR], person: { fullName: m.fullName } });
  return { ...m, email };
}

async function signedOperator(opts: { mfaVerifiedAt?: Date | null } = {}): Promise<CurrentUser> {
  const op = await makeOperator();
  await signInAs(op, undefined, opts);
  return op;
}

const revealCalls = () => identityFake.calls.filter((c) => c.method === "revealPartyDetails");

describe("реестр субмерчантов: кто попадает", () => {
  it("только одобренные, с проверенными документами и не заблокированные; на экране — последние 4 символа", async () => {
    const ok = await master({ legalName: "ИП Реестр" });
    await master({ status: "PENDING" });
    await master({ status: "REJECTED" });
    await master({ kyc: "PENDING" });
    await master({ kyc: "REJECTED" });
    await master({ blocked: true });
    const op = await signedOperator();

    const list = await listSubmerchants(op);
    expect(list).toEqual([{ executorId: ok.executor.id, legalName: "ИП Реестр", legalForm: "ИП", binIinLast4: expect.stringMatching(/^\d{4}$/), ibanLast4: "0100", missing: [] }]);

    const { file, rows, exportId } = await buildSubmerchantsXlsx(op);
    expect(rows).toBe(1);
    const sheet = readXlsx(new Uint8Array(file)).rows(SUBMERCHANT_SHEET);
    expect(sheet).toHaveLength(2);
    const bin = identityFake.partyNumbersOf(ok.id)?.binIin;
    expect(sheet[1].slice(0, 11)).toEqual([
      "1",
      "ИП Реестр",
      "ИП",
      bin,
      "",
      "Нет",
      ok.fullName,
      bin,
      `+7 700 000 ${ok.phone.slice(-4, -2)} ${ok.phone.slice(-2)}`,
      ok.email,
      IBAN,
    ]);
    // identity раскрыл одного мастера для цели реестра со ссылкой на выгрузку.
    expect(revealCalls()).toHaveLength(1);
    expect(identityFake.auditEvents.filter((e) => e.action === "pii.revealed").map((e) => [e.userId, e.after])).toEqual([
      [ok.id, expect.objectContaining({ purpose: "SUBMERCHANT_REGISTRY", reference_id: `registry:${exportId}` })],
    ]);
  });

  it("51 мастер — 51 строка: identity раскрывает пачками по 50", async () => {
    for (let i = 0; i < 51; i += 1) await master();
    const op = await signedOperator();
    const { file, rows } = await buildSubmerchantsXlsx(op);
    expect(rows).toBe(51);
    const sheet = readXlsx(new Uint8Array(file)).rows(SUBMERCHANT_SHEET);
    expect(sheet).toHaveLength(52);
    expect(sheet.slice(1).map((r) => r[0])).toEqual(Array.from({ length: 51 }, (_, i) => String(i + 1)));
    expect(revealCalls().map((c) => (c.request as { userIds: string[] }).userIds.length)).toEqual([50, 1]);
  });

  it("чего не хватает: нет счёта — iban, почта не подтверждена — email; в файле ячейки пустые", async () => {
    await master({ iban: false, email: false });
    const op = await signedOperator();
    expect((await listSubmerchants(op))[0]).toMatchObject({ ibanLast4: null, missing: ["iban", "email"] });
    const sheet = readXlsx(new Uint8Array((await buildSubmerchantsXlsx(op)).file)).rows(SUBMERCHANT_SHEET);
    expect([sheet[1][9] ?? "", sheet[1][10] ?? ""]).toEqual(["", ""]);
  });
});

describe("реестр субмерчантов: неполный ответ identity", () => {
  for (const identity of ["none", "noParty"] as const) {
    it(`identity не раскрыл одного мастера (${identity}) — отказ без файла и без аудита выгрузки; в логе только числа`, async () => {
      const kept = await master();
      const lost = await master({ identity });
      const op = await signedOperator();
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
      await expect(buildSubmerchantsXlsx(op)).rejects.toMatchObject({ code: "UNAVAILABLE", details: { reason: "registry_incomplete" } });
      expect(await db.auditEvent.count({ where: { action: "operator.submerchants.exported" } })).toBe(0);
      expect(warn).toHaveBeenCalledWith("operator.submerchants.incomplete", { expected: 2, received: 1 });
      const logged = JSON.stringify(warn.mock.calls);
      for (const value of [kept.id, lost.id, kept.phone, lost.phone, IBAN]) expect(logged).not.toContain(value);
    });
  }
});

describe("реестр субмерчантов: права и аудит", () => {
  it("мастер и покупатель — FORBIDDEN, identity не вызывается", async () => {
    await master();
    const buyer = await makeClient();
    const executor = await makeExecutor();
    for (const u of [buyer, executor]) {
      await signInAs(u);
      await expect(listSubmerchants(u)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(buildSubmerchantsXlsx(u)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(revealCalls()).toEqual([]);
  });

  it("оператор без второго фактора в сессии — отказ identity (MFA_REQUIRED), аудита выгрузки нет", async () => {
    await master();
    const op = await signedOperator({ mfaVerifiedAt: null });
    await expect(buildSubmerchantsXlsx(op)).rejects.toMatchObject({ code: "MFA_REQUIRED" });
    expect(await db.auditEvent.count({ where: { action: "operator.submerchants.exported" } })).toBe(0);
  });

  it("флаг выключен — NOT_FOUND без раскрытия", async () => {
    await master();
    const op = await signedOperator();
    setEnv({ FEATURE_SUBMERCHANT_REGISTRY: undefined });
    await expect(buildSubmerchantsXlsx(op)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(revealCalls()).toEqual([]);
  });

  it("выгрузка — событие аудита operator.submerchants.exported: кто, сколько строк, идентификатор выгрузки; без ПДн", async () => {
    const m = await master();
    const op = await signedOperator();
    const { exportId } = await buildSubmerchantsXlsx(op);
    const events = await db.auditEvent.findMany({ where: { action: "operator.submerchants.exported" } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorId: op.id, actorRole: "OPERATOR", after: { rows: 1, exportId } });
    const text = JSON.stringify(events[0], (_, v: unknown) => (typeof v === "bigint" ? String(v) : v));
    for (const value of [IBAN, m.phone, m.email, identityFake.partyNumbersOf(m.id)?.binIin ?? "?"]) expect(text).not.toContain(value);
  });
});
