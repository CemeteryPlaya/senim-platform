import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DealStatus } from "@/generated/prisma/enums";
import { KycStatus, LegalForm } from "@/gen/senim/identity/v1/identity_pb";
import { testBin, testIin } from "@/seed/kz-id";
import { ru } from "@/i18n/ru";
import { agreeToContract } from "@/modules/requests";
import { encryptPii, hashPii, last4 } from "@/platform/crypto";
import { db } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { makeClient, makeExecutor, makeOperator } from "../../../test/factories";
import { makeDeal } from "../../../test/factories/deal";
import { makeMeasured, withPreContractFlows } from "../../../test/factories/requests";
import { asBrowser, freshBrowser, setEnv } from "../../../test/factories/identity";
import { signInAs } from "../../../test/factories/session";
import { identityFake } from "../../../test/stubs/identity";
import { registerExecutor as register, reviewExecutorRegistration, type ExecutorRegistrationInput } from "./registration";
import { hasOpenOrders } from "./one-role";
import { getOwnKyc, submitKycDocuments } from "./kyc";
import { canCorrectIdentity, correctPersonIdentity, isPersonError } from "./person-identity";
import { getCurrentUser } from "./session";
import { sessionCookieName } from "./session-cookie";

vi.mock("next/headers", async () => (await import("../../../test/factories/identity")).nextHeadersMock);

const sessions = new Map<string, Promise<string>>();
beforeEach(() => {
  freshBrowser();
  sessions.clear();
  // Правило ADR-023 закрыто флагом до решения владельца; без флага — свой случай ниже.
  setEnv({ FEATURE_ONE_ROLE: "true" });
});

const t = ru.identity.registration.errors;
const person = ru.identity.clientIdentity;

/**
 * Регистрация от лица вошедшего человека: у каждого пользователя своя сессия identity (токен запоминается, повтор идёт
 * с той же сессией), вызов идёт в своём «браузере» (asBrowser) — одновременные регистрации разных людей не путают токены.
 */
async function registerExecutor(user: Parameters<typeof register>[0], input: ExecutorRegistrationInput) {
  return inSession(user, () => register(user, input));
}

/** Действие от лица вошедшего человека: в его сессии identity и в его «браузере» (см. registerExecutor). */
async function inSession<T>(user: { id: string }, call: () => Promise<T>): Promise<T> {
  let signedIn = sessions.get(user.id);
  if (signedIn === undefined) {
    signedIn = signInAs(user);
    sessions.set(user.id, signedIn);
  }
  const token = await signedIn;
  return asBrowser({ [sessionCookieName()]: token }, call);
}

const IIN = testIin("910803", 3, 21);
const BIN = testBin("2101", 16);
const DIRECTOR_IIN = testIin("800215", 3, 41);

const selfEmployed: ExecutorRegistrationInput = {
  legalForm: "SELF_EMPLOYED",
  legalName: "Ерлан Жумабаев",
  // ИП и самозанятый номер не вводят (Ruling U): схема анкеты отдаёт пустой, identity берёт ИИН личности.
  binIin: "",
  city: "Астана",
  yearsExperience: 7,
  signer: { fullName: "Ерлан Жумабаев", iin: null },
};

const ip: ExecutorRegistrationInput = { ...selfEmployed, legalForm: "IP", legalName: "ИП «Дала»", signer: { fullName: "Жумабаев Ерлан", iin: null } };

const too: ExecutorRegistrationInput = {
  ...selfEmployed,
  legalForm: "TOO",
  legalName: "ТОО «Ағаш»",
  binIin: BIN,
  signer: { fullName: "Тулегенов Бауыржан", iin: DIRECTOR_IIN },
};

/** Заказчик с ИИН личности и подтверждённой почтой (без неё анкету не подать): личность с этим ИИН есть в identity. */
async function clientWithIin(iin = IIN) {
  const user = await makeClient({ emailVerified: true });
  await db.user.update({ where: { id: user.id }, data: { iinEnc: encryptPii(iin), iinHash: hashPii(iin), iinLast4: last4(iin) } });
  return { ...user, iinLast4: last4(iin) };
}

/** Вошёл по SMS и подтвердил почту: ни ФИО, ни ИИН в записи пользователя нет. */
async function smsUser() {
  const user = await makeClient({ emailVerified: true });
  await db.user.update({ where: { id: user.id }, data: { fullName: null, iinEnc: null, iinHash: null, iinLast4: null } });
  return { ...user, fullName: null, iinLast4: null };
}

async function failure(p: Promise<unknown>): Promise<AppError> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  if (!(e instanceof AppError)) throw new Error(`ожидалась AppError, получено: ${String(e)}`);
  return e;
}

/** Статус сделки и её заявки — как после завершения или в пути: заявка подписанной сделки закрыта. */
async function finishDeal(dealId: string, status: DealStatus) {
  await db.deal.update({ where: { id: dealId }, data: { status, request: { update: { status: "CLOSED" } } } });
}

const codeOf = async (p: Promise<unknown>) => (await failure(p)).code;
const callsOf = (method: string) => identityFake.calls.filter((c) => c.method === method);
const profileOf = (profileId: string) => db.executorProfile.findUniqueOrThrow({ where: { id: profileId } });

/** Профиль после регистрации — проекция стороны identity: ни шифртекстов, ни HMAC в старой базе. */
async function expectNoPiiColumns(profileId: string) {
  expect(await profileOf(profileId)).toMatchObject({ binIinEnc: null, binIinHash: null, signerIinEnc: null, signerIinHash: null, payoutIbanEnc: null });
}

describe("registerExecutor", () => {
  it("создаёт профиль PENDING из ответа identity, без шифртекстов; добавляет роль исполнителя и уведомляет операторов", async () => {
    const [op1, op2] = [await makeOperator(), await makeOperator()];
    const user = await clientWithIin();

    // Район и улицу от формы v1 сервис принимает, но не пишет (ADR-016): у мастера только город.
    const { profileId } = await registerExecutor(user, { ...selfEmployed, district: "Есильский район", streetAddress: "ул. Сыганак, 10" });

    const profile = await db.executorProfile.findUniqueOrThrow({ where: { id: profileId }, include: { user: true } });
    expect(profile).toMatchObject({
      district: "",
      streetAddress: "",
      userId: user.id,
      status: "PENDING",
      segment: null,
      legalForm: "SELF_EMPLOYED",
      legalName: "Ерлан Жумабаев",
      binIinLast4: IIN.slice(-4),
      signerFullName: "Ерлан Жумабаев",
      payoutIbanLast4: null,
      kycStatus: "PENDING",
      city: "Астана",
      yearsExperience: 7,
    });
    await expectNoPiiColumns(profileId);
    expect(identityFake.partyNumbersOf(user.id)).toEqual({ binIin: IIN, signerIin: "", payoutIban: "" });
    // Роль добавлена к выданным, заказчик остаётся заказчиком (ADR-004); активную роль переключает экран.
    expect(profile.user.roles).toEqual(["CLIENT", "EXECUTOR"]);

    const audit = await db.auditEvent.findFirstOrThrow({ where: { action: "executor.registered" } });
    expect(audit).toMatchObject({ actorId: user.id, scope: `executor:${profileId}`, entityType: "executor", entityId: profileId });
    expect(JSON.stringify([audit.before, audit.after, audit.meta])).not.toContain(IIN);

    const notes = await db.notification.findMany({ where: { kind: "registration.pending" } });
    expect(notes.map((n) => n.userId).sort()).toEqual([op1.id, op2.id].sort());
    expect(notes[0].link).toBe(`/operator/executors/${profileId}`);
  });

  it("порядок: GrantRole, потом RegisterParty; ключи случайные, реквизиты — без ИИН у ИП и самозанятого", async () => {
    const user = await clientWithIin();

    await registerExecutor(user, selfEmployed);

    const order = identityFake.calls.map((c) => c.method).filter((m) => m === "grantRole" || m === "registerParty");
    expect(order).toEqual(["grantRole", "registerParty"]);
    const uuid = expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(callsOf("grantRole")[0].request).toMatchObject({ role: 2, idempotencyKey: uuid });
    expect(callsOf("registerParty")[0].request).toMatchObject({
      legalForm: LegalForm.SELF_EMPLOYED,
      legalName: "Ерлан Жумабаев",
      binIin: "",
      signerFullName: "Ерлан Жумабаев",
      signerIin: "",
      idempotencyKey: uuid,
    });
  });

  it("RegisterParty оборвался после записи: повтор с тем же ключом даёт тот же ответ, профиль создан", async () => {
    // Роль уже выдана (прежняя попытка): первый изменяющий вызов — RegisterParty.
    const client = await clientWithIin();
    await db.user.update({ where: { id: client.id }, data: { roles: ["CLIENT", "EXECUTOR"] } });
    const user = { ...client, roles: ["CLIENT" as const, "EXECUTOR" as const] };
    await inSession(user, async () => undefined);
    identityFake.failNextAfterEffect();

    const { profileId } = await registerExecutor(user, too);

    const calls = callsOf("registerParty");
    expect(calls).toHaveLength(2);
    expect((calls[1].request as { idempotencyKey: string }).idempotencyKey).toBe((calls[0].request as { idempotencyKey: string }).idempotencyKey);
    expect((await profileOf(profileId)).binIinLast4).toBe(BIN.slice(-4));
  });

  it("отказ RegisterParty после выдачи роли: профиль не создан, повтор с другими реквизитами проходит, роль выдана один раз", async () => {
    await registerExecutor(await clientWithIin(testIin("930114", 3, 24)), too);
    const user = await clientWithIin();

    // Тот же БИН у другого номера: роль уже выдана, identity отказал — до транзакции старой базы дело не дошло.
    expect(await codeOf(registerExecutor(user, too))).toBe("CONFLICT");
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).roles).toEqual(["CLIENT", "EXECUTOR"]);
    expect(await db.executorProfile.count({ where: { userId: user.id } })).toBe(0);

    const { profileId } = await registerExecutor(user, { ...too, binIin: testBin("2101", 17) });

    expect((await profileOf(profileId)).userId).toBe(user.id);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).roles).toEqual(["CLIENT", "EXECUTOR"]);
    // Три вызова: чужая регистрация и две попытки этого человека (в тесте `user` устарел, повтор снова зовёт GrantRole: granted=false).
    expect(callsOf("grantRole")).toHaveLength(3);
    expect((await identityFake.client.authenticate({ sessionToken: await sessions.get(user.id)! })).user?.roles).toEqual([1, 2]);
  });

  it("повтор из новой сессии: роль уже есть в проекции, GrantRole не вызывается", async () => {
    await registerExecutor(await clientWithIin(testIin("930114", 3, 24)), too);
    const user = await clientWithIin();
    expect(await codeOf(registerExecutor(user, too))).toBe("CONFLICT");

    freshBrowser();
    await signInAs(user);
    const fresh = (await getCurrentUser())!;
    expect(fresh.roles).toEqual(["CLIENT", "EXECUTOR"]);
    const grantsBefore = callsOf("grantRole").length;

    await register(fresh, { ...too, binIin: testBin("2101", 17) });

    expect(callsOf("grantRole")).toHaveLength(grantsBefore);
    expect(await db.executorProfile.count({ where: { userId: user.id } })).toBe(1);
  });

  it("без сессии — UNAUTHENTICATED, ничего не создано", async () => {
    const user = await clientWithIin();
    expect(await codeOf(register(user, selfEmployed))).toBe("UNAUTHENTICATED");
    expect(await db.executorProfile.count()).toBe(0);
  });

  it("ТОО регистрируется по БИН: в профиле — последние 4 цифры, сам БИН — только в identity", async () => {
    const user = await clientWithIin();
    const { profileId } = await registerExecutor(user, too);
    expect(await profileOf(profileId)).toMatchObject({ legalForm: "TOO", binIinLast4: BIN.slice(-4) });
    await expectNoPiiColumns(profileId);
    expect(identityFake.partyNumbersOf(user.id)?.binIin).toBe(BIN);
  });

  it("профиль на проверке или подтверждён — CONFLICT «уже подали» без вызова identity, реквизиты не меняются", async () => {
    const user = await clientWithIin();
    const { profileId } = await registerExecutor(user, too);
    const calls = callsOf("registerParty").length;

    const changed = { ...too, legalName: "ТОО «Шебер»", binIin: testBin("2101", 19) };
    expect(await failure(registerExecutor({ ...user, role: "EXECUTOR" }, changed))).toMatchObject({ code: "CONFLICT", message: t.alreadyRegistered });
    await reviewExecutorRegistration(await makeOperator(), profileId, { approve: true, segment: "COMFORT" });
    expect(await failure(registerExecutor({ ...user, role: "EXECUTOR" }, changed))).toMatchObject({ code: "CONFLICT", message: t.alreadyRegistered });

    expect(callsOf("registerParty")).toHaveLength(calls);
    expect(identityFake.partyNumbersOf(user.id)?.binIin).toBe(BIN);
    expect(await profileOf(profileId)).toMatchObject({ legalName: "ТОО «Ағаш»", binIinLast4: BIN.slice(-4) });
  });

  it("двойная отправка формы создаёт один профиль, второй ответ — понятный конфликт", async () => {
    const user = await clientWithIin();

    const results = await Promise.allSettled([registerExecutor(user, selfEmployed), registerExecutor(user, selfEmployed)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.reason).toBeInstanceOf(AppError);
    expect((rejected?.reason as AppError).code).toBe("CONFLICT");
    expect(await db.executorProfile.count()).toBe(1);
  });

  it("тот же БИН с другого номера — конфликт с текстом о реквизитах, в том числе при одновременной отправке", async () => {
    await registerExecutor(await clientWithIin(testIin("930114", 3, 24)), too);
    // iin_taken на БИН стороны — не текст про ИИН личности (тот — у шага «ФИО и ИИН»).
    expect(await failure(registerExecutor(await clientWithIin(), too))).toMatchObject({ code: "CONFLICT", message: t.binIinTaken });
    expect(t.binIinTaken).not.toBe(ru.identity.clientIdentity.iinTaken);

    const other = { ...too, binIin: testBin("2101", 18) };
    const [a, b] = [await clientWithIin(testIin("850101", 3, 31)), await clientWithIin(testIin("850101", 3, 32))];
    const codes = await Promise.all([registerExecutor(a, other), registerExecutor(b, other)].map((p) => codeOf(p).catch(() => "OK")));
    expect(codes.sort()).toEqual(["CONFLICT", "OK"]);
    expect(await db.executorProfile.count()).toBe(2);
  });

  it("перебор ИИН/БИН упирается в лимит web: не больше 5 попыток регистрации в час, шестая не доходит до identity", async () => {
    await registerExecutor(await clientWithIin(testIin("930114", 3, 24)), too);
    const prober = await clientWithIin();
    for (let i = 0; i < 5; i++) expect(await codeOf(registerExecutor(prober, too))).toBe("CONFLICT");
    const before = callsOf("registerParty").length;
    expect(await codeOf(registerExecutor(prober, too))).toBe("RATE_LIMITED");
    expect(callsOf("registerParty")).toHaveLength(before);
  });

  it("покупатель с законченным заказом и черновиком становится мастером на том же номере: роль CLIENT и заявки остаются", async () => {
    const user = await clientWithIin();
    const request = await db.request.create({ data: { clientId: user.id, mode: "TENDER", status: "CANCELLED", publishedAt: new Date() } });
    await db.request.create({ data: { clientId: user.id, mode: "TENDER" } });

    await registerExecutor(user, selfEmployed);

    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ role: "CLIENT", roles: ["CLIENT", "EXECUTOR"] });
    expect(await db.request.findUniqueOrThrow({ where: { id: request.id } })).toMatchObject({ clientId: user.id });
  });

  it.each(["PLATFORM_MEASURING", "OPEN", "OFFER_CHOSEN", "MEASURING", "CONTRACTING"] as const)("у покупателя открытая заявка (%s) — отказ до identity и лимита (ADR-023)", async (status) => {
    const user = await clientWithIin();
    await db.request.create({ data: { clientId: user.id, mode: "TENDER", status, publishedAt: new Date() } });

    expect(await failure(registerExecutor(user, selfEmployed))).toMatchObject({ code: "CONFLICT", message: ru.oneRole.errors.openOrders });
    expect(callsOf("grantRole")).toHaveLength(0);
    expect(callsOf("registerParty")).toHaveLength(0);
    expect(await db.rateLimitBucket.findUnique({ where: { key: `registration:user:${user.id}` } })).toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).roles).toEqual(["CLIENT"]);
  });

  it.each([
    ["CREATED", false],
    ["PAID_HOLD", false],
    ["IN_PROGRESS", false],
    ["READY", false],
    ["ACCEPTED", false],
    ["SPLIT_PAYOUT", true],
    ["CANCELLED", true],
    ["REFUNDED", true],
  ] as const)("сделка покупателя %s: анкета принимается — %s", async (status, accepted) => {
    const user = await clientWithIin();
    const { dealId } = await makeDeal({ client: user });
    await finishDeal(dealId, status);

    const outcome = await registerExecutor(user, selfEmployed).then(
      () => true,
      (e: AppError) => e.message !== ru.oneRole.errors.openOrders,
    );
    expect(outcome).toBe(accepted);
  });

  it("флаг oneRole выключен (по умолчанию): открытая заявка анкете не мешает, как в ADR-004", async () => {
    setEnv({ FEATURE_ONE_ROLE: undefined });
    const user = await clientWithIin();
    await db.request.create({ data: { clientId: user.id, mode: "TENDER", status: "OPEN", publishedAt: new Date() } });
    expect(await hasOpenOrders(user.id)).toBe(false);
    await expect(registerExecutor(user, selfEmployed)).resolves.toMatchObject({ profileId: expect.any(String) });
  });

  it("чужие сделки и свои сделки мастером анкете после отказа не мешают", async () => {
    const f = await makeDeal();
    const user = await clientWithIin();
    await expect(registerExecutor(user, selfEmployed)).resolves.toMatchObject({ profileId: expect.any(String) });
    await db.executorProfile.update({ where: { userId: f.executor.id }, data: { status: "REJECTED" } });
    expect(await hasOpenOrders(f.executor.id)).toBe(false);
    expect(await hasOpenOrders(f.client.id)).toBe(true);
  });

  it("заявку отправили между проверкой и записью анкеты — профиля нет, после её отмены та же анкета проходит", async () => {
    const client = await clientWithIin();
    const user = { ...client, roles: ["CLIENT" as const, "EXECUTOR" as const] };
    const draft = await db.request.create({ data: { clientId: user.id, mode: "TENDER" } });
    const original = identityFake.client.registerParty.bind(identityFake.client);
    const spy = vi.spyOn(identityFake.client, "registerParty").mockImplementationOnce(async (...args) => {
      const res = await original(...args);
      await db.request.update({ where: { id: draft.id }, data: { status: "OPEN", publishedAt: new Date() } });
      return res;
    });
    try {
      await db.user.update({ where: { id: user.id }, data: { roles: user.roles } });
      expect(await failure(registerExecutor(user, selfEmployed))).toMatchObject({ code: "CONFLICT", message: ru.oneRole.errors.openOrders });
    } finally {
      spy.mockRestore();
    }
    expect(await db.executorProfile.count({ where: { userId: user.id } })).toBe(0);

    await db.request.update({ where: { id: draft.id }, data: { status: "CANCELLED" } });
    await expect(registerExecutor(user, selfEmployed)).resolves.toMatchObject({ profileId: expect.any(String) });
  });

  it("оператор не может зарегистрироваться исполнителем: identity не вызывается", async () => {
    expect(await codeOf(registerExecutor(await makeOperator(), selfEmployed))).toBe("FORBIDDEN");
    expect(callsOf("registerParty")).toHaveLength(0);
  });
});

describe("повторная подача после отказа (Ruling T)", () => {
  /** Исполнитель подал анкету, оператор отказал. */
  async function rejected(input: ExecutorRegistrationInput) {
    const u = await clientWithIin();
    const { profileId } = await registerExecutor(u, input);
    const operator = await makeOperator();
    await inSession(operator, () => reviewExecutorRegistration(operator, profileId, { approve: false, reason: "Проверьте данные" }));
    return { user: { ...u, role: "EXECUTOR" as const }, profileId };
  }

  it("те же реквизиты: профиль снова PENDING с новым адресом, роль не дублируется", async () => {
    const { user, profileId } = await rejected(selfEmployed);

    const again = await registerExecutor(user, { ...selfEmployed, district: "Алматинский район", yearsExperience: 9 });

    expect(again.profileId).toBe(profileId);
    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", rejectReason: null, reviewedAt: null, district: "", yearsExperience: 9 });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).roles).toEqual(["CLIENT", "EXECUTOR"]);
  });

  it("после отказа можно исправить данные и подать снова", async () => {
    const { user, profileId } = await rejected(selfEmployed);

    const again = await registerExecutor(user, { ...selfEmployed, legalName: "Жумабаев Ерлан" });

    expect(again.profileId).toBe(profileId);
    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", rejectReason: null, legalName: "Жумабаев Ерлан", signerFullName: "Жумабаев Ерлан" });
    expect(identityFake.auditEvents.filter((e) => e.userId === user.id && e.action.startsWith("party.")).map((e) => e.action)).toEqual([
      "party.registered",
      "party.replaced",
    ]);
  });

  it("документы ждали проверки: с анкетой отклоняются и они — исправленные ФИО принимаются, документы загружаются заново", async () => {
    const u = await clientWithIin();
    const { profileId } = await registerExecutor(u, selfEmployed);
    sessions.set(u.id, signInAs(u, "EXECUTOR"));
    const master = (status: "PENDING" | "REJECTED") => ({ ...u, role: "EXECUTOR" as const, executor: { id: profileId, publicNumber: 1, status } });
    let n = 0;
    const file = async (purpose: "KYC_ID" | "KYC_REGISTRATION") =>
      (await db.storedFile.create({ data: { storageKey: `kyc/reg/${(n += 1)}.jpg`, provider: "local", purpose, contentType: "image/jpeg", size: 1000, sha256: "4".repeat(64), uploadedById: u.id } })).id;
    const files = async () => ({ idFileIds: [await file("KYC_ID")], registrationFileIds: [await file("KYC_REGISTRATION")] });
    await inSession(u, async () => submitKycDocuments(master("PENDING"), await files()));

    const operator = await makeOperator();
    await inSession(operator, () => reviewExecutorRegistration(operator, profileId, { approve: false, reason: "ФИО не совпадает с удостоверением" }));

    expect(await inSession(u, () => getOwnKyc(master("REJECTED")))).toMatchObject({ state: "REJECTED", rejectReason: "Анкета не прошла проверку: ФИО не совпадает с удостоверением" });
    // Одно уведомление об одном решении: про анкету.
    expect(await db.notification.count({ where: { userId: u.id, kind: "kyc.rejected" } })).toBe(0);
    // Пока анкета не исправлена, документы не принимаются: они снова закрыли бы её.
    expect(await failure(inSession(u, async () => submitKycDocuments(master("REJECTED"), await files())))).toMatchObject({ code: "CONFLICT", message: ru.identity.kyc.errors.registrationRejected });

    await registerExecutor(master("REJECTED"), { ...selfEmployed, legalName: "Жумабаев Ерлан", signer: { fullName: "Жумабаев Ерлан", iin: null } });
    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", legalName: "Жумабаев Ерлан" });
    await inSession(u, async () => submitKycDocuments(master("PENDING"), await files()));
    expect(await inSession(u, () => getOwnKyc(master("PENDING")))).toMatchObject({ state: "PENDING" });
  });

  it("ТОО: новый директор и БИН заменяют прежние в identity и в профиле", async () => {
    const { user, profileId } = await rejected(too);

    const newDirector = testIin("820304", 4, 42);
    const newBin = testBin("2101", 20);
    await registerExecutor(user, { ...too, binIin: newBin, signer: { fullName: "Ахметова Сауле", iin: newDirector } });

    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", signerFullName: "Ахметова Сауле", binIinLast4: newBin.slice(-4) });
    await expectNoPiiColumns(profileId);
    expect(identityFake.partyNumbersOf(user.id)).toMatchObject({ binIin: newBin, signerIin: newDirector });
  });

  it("смена ТОО на ИП: ИИН прежнего директора стирается, номер — ИИН личности", async () => {
    const { user, profileId } = await rejected(too);

    await registerExecutor(user, ip);

    expect(await profileOf(profileId)).toMatchObject({ legalForm: "IP", signerFullName: "Жумабаев Ерлан", binIinLast4: IIN.slice(-4) });
    expect(identityFake.partyNumbersOf(user.id)).toMatchObject({ binIin: IIN, signerIin: "" });
  });

  it("KYC уже на проверке в identity — другие реквизиты не принимаются: CONFLICT с текстом, профиль остаётся отклонённым", async () => {
    const { user, profileId } = await rejected(too);
    identityFake.setKycStatus(user.id, KycStatus.PENDING);

    const e = await failure(registerExecutor(user, { ...too, legalName: "ТОО «Шебер»" }));

    expect(e).toMatchObject({ code: "CONFLICT", message: t.partyExists });
    expect(await profileOf(profileId)).toMatchObject({ status: "REJECTED", legalName: "ТОО «Ағаш»" });
  });
});

describe("ФИО и ИИН с ошибкой: исправление в анкете (ADR-021)", () => {
  const NEW_IIN = testIin("870304", 3, 61);
  const accountOf = (userId: string) => db.user.findUniqueOrThrow({ where: { id: userId } });

  /** Мастер подал анкету с ошибочным ИИН, оператор отклонил. Пользователь — как его прочтёт следующий запрос. */
  async function rejectedMaster(reason = "ИИН не совпадает с удостоверением") {
    const user = await smsUser();
    const { profileId } = await registerExecutor(user, { ...selfEmployed, ownIin: IIN });
    const operator = await makeOperator();
    await inSession(operator, () => reviewExecutorRegistration(operator, profileId, { approve: false, reason }));
    const { fullName, iinLast4 } = await accountOf(user.id);
    return { user: { ...user, role: "EXECUTOR" as const, roles: ["CLIENT" as const, "EXECUTOR" as const], fullName, iinLast4 }, profileId };
  }

  it("отклонили из-за ИИН — в новой анкете другой ИИН: он в личности, реквизитах и профиле, прежний свободен", async () => {
    const { user, profileId } = await rejectedMaster();

    const again = await registerExecutor(user, { ...selfEmployed, ownIin: NEW_IIN });

    expect(again.profileId).toBe(profileId);
    expect(identityFake.personIinOf(user.id)).toBe(NEW_IIN);
    expect(identityFake.partyNumbersOf(user.id)?.binIin).toBe(NEW_IIN);
    expect(await accountOf(user.id)).toMatchObject({ iinLast4: last4(NEW_IIN) });
    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", binIinLast4: last4(NEW_IIN) });
    // Прежним ИИН может воспользоваться его владелец.
    const owner = await smsUser();
    await registerExecutor(owner, { ...ip, ownIin: IIN });
    expect(identityFake.personIinOf(owner.id)).toBe(IIN);
    const audit = await db.auditEvent.findMany();
    expect(JSON.stringify(audit.map((a) => [a.before, a.after, a.meta]))).not.toMatch(/\d{12}/);
  });

  it("документы уже подтвердили, а анкету отклонили из-за ИИН: документы сняты с ней, новый ИИН принимается", async () => {
    const user = await smsUser();
    const { profileId } = await registerExecutor(user, { ...selfEmployed, ownIin: IIN });
    identityFake.setKycStatus(user.id, KycStatus.VERIFIED);
    await db.executorProfile.update({ where: { id: profileId }, data: { kycStatus: "VERIFIED" } });
    const operator = await makeOperator();

    await inSession(operator, () => reviewExecutorRegistration(operator, profileId, { approve: false, reason: "ИИН не совпадает с удостоверением" }));

    expect(await profileOf(profileId)).toMatchObject({ status: "REJECTED", kycStatus: "REJECTED", kycRejectReason: "Анкета не прошла проверку: ИИН не совпадает с удостоверением" });
    expect(await db.notification.count({ where: { userId: user.id, kind: "kyc.rejected" } })).toBe(0);
    expect(await canCorrectIdentity(user.id)).toBe(true);
    const { fullName, iinLast4 } = await accountOf(user.id);
    await registerExecutor({ ...user, role: "EXECUTOR", roles: ["CLIENT", "EXECUTOR"], fullName, iinLast4 }, { ...selfEmployed, ownIin: NEW_IIN });
    expect(identityFake.personIinOf(user.id)).toBe(NEW_IIN);
    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", binIinLast4: last4(NEW_IIN) });
  });

  it("identity не ответил при отказе — анкета остаётся на проверке, мастеру ничего не пришло; оператор повторяет", async () => {
    const user = await smsUser();
    const { profileId } = await registerExecutor(user, { ...selfEmployed, ownIin: IIN });
    const operator = await makeOperator();
    const reject = () => inSession(operator, () => reviewExecutorRegistration(operator, profileId, { approve: false, reason: "Проверьте ИИН" }));
    identityFake.failNextWithCode("mfa_required");

    await failure(reject());

    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", rejectReason: null });
    expect(await db.notification.count({ where: { userId: user.id, kind: "registration.rejected" } })).toBe(0);
    await reject();
    expect(await profileOf(profileId)).toMatchObject({ status: "REJECTED" });
  });

  it("identity отклонил подтверждённые документы, а ответ потерялся: повтор отказа доводит дело до конца, ИИН можно исправить", async () => {
    const user = await smsUser();
    const { profileId } = await registerExecutor(user, { ...selfEmployed, ownIin: IIN });
    identityFake.setKycStatus(user.id, KycStatus.VERIFIED);
    await db.executorProfile.update({ where: { id: profileId }, data: { kycStatus: "VERIFIED" } });
    const operator = await makeOperator();
    const reject = () => inSession(operator, () => reviewExecutorRegistration(operator, profileId, { approve: false, reason: "Проверьте ИИН" }));
    // Транзакция web откатилась уже после записи в identity.
    const real = identityFake.client.reviewKyc.bind(identityFake.client);
    const lost = vi.spyOn(identityFake.client, "reviewKyc").mockImplementation(async (...args) => {
      await real(...args);
      throw new AppError("UNAVAILABLE", "сбой");
    });
    await failure(reject());
    lost.mockRestore();
    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", kycStatus: "VERIFIED" });

    await reject();

    expect(await profileOf(profileId)).toMatchObject({ status: "REJECTED", kycStatus: "REJECTED", kycRejectReason: "Анкета не прошла проверку: Проверьте ИИН" });
    expect(await canCorrectIdentity(user.id)).toBe(true);
  });

  it("в истории карточки оператор видит, что исправлено, — без значений", async () => {
    const { user, profileId } = await rejectedMaster();
    await registerExecutor(user, { ...selfEmployed, ownIin: NEW_IIN });
    const event = await db.auditEvent.findFirstOrThrow({ where: { action: "executor.identity_corrected" } });
    expect(event).toMatchObject({ actorId: user.id, scope: `executor:${profileId}`, meta: { fields: ["iin"] } });
    expect(JSON.stringify([event.before, event.after, event.meta])).not.toMatch(/\d{4}/);
  });

  it("ИИН исправился, а реквизиты не записались: повтор той же анкеты доводит дело до конца, в identity исправление одно", async () => {
    const { user, profileId } = await rejectedMaster();
    // Первый вызов identity — исправление, второй — реквизиты: отказывает второй.
    const real = identityFake.client.registerParty;
    const broken = vi.spyOn(identityFake.client, "registerParty").mockRejectedValue(new AppError("UNAVAILABLE", "сбой"));
    expect(await failure(registerExecutor(user, { ...selfEmployed, ownIin: NEW_IIN }))).toMatchObject({ code: "UNAVAILABLE" });
    expect(await profileOf(profileId)).toMatchObject({ status: "REJECTED" });
    expect(await accountOf(user.id)).toMatchObject({ iinLast4: last4(NEW_IIN) });
    broken.mockRestore();
    expect(identityFake.client.registerParty).toBe(real);

    const { fullName, iinLast4 } = await accountOf(user.id);
    await registerExecutor({ ...user, fullName, iinLast4 }, { ...selfEmployed, ownIin: NEW_IIN });

    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", binIinLast4: last4(NEW_IIN) });
    expect(identityFake.auditEvents.filter((e) => e.userId === user.id && e.action === "user.identity.corrected")).toHaveLength(1);
  });

  it("исправлено только ФИО: ИИН прежний, оператор сверяет документы с новым ФИО", async () => {
    const { user } = await rejectedMaster();
    await registerExecutor(user, { ...selfEmployed, legalName: "Жумабаев Ерлан Маратович", signer: { fullName: "Жумабаев Ерлан Маратович", iin: null } });
    expect(callsOf("correctPerson")[0].request).toMatchObject({ fullName: "Жумабаев Ерлан Маратович", iin: "" });
    expect(await accountOf(user.id)).toMatchObject({ fullName: "Жумабаев Ерлан Маратович", iinLast4: last4(IIN) });
  });

  it("ФИО и ИИН те же — личность не трогаем", async () => {
    const { user } = await rejectedMaster();
    await registerExecutor(user, selfEmployed);
    expect(callsOf("correctPerson")).toHaveLength(0);
  });

  it("новый ИИН занят — отказ у поля ownIin, анкета остаётся отклонённой, ИИН прежний", async () => {
    const other = await smsUser();
    await registerExecutor(other, { ...ip, ownIin: NEW_IIN });
    const { user, profileId } = await rejectedMaster();

    const e = await failure(registerExecutor(user, { ...selfEmployed, ownIin: NEW_IIN }));

    expect(e).toMatchObject({ code: "CONFLICT", details: { fieldErrors: { ownIin: [person.iinTaken] }, source: "person" } });
    expect(await profileOf(profileId)).toMatchObject({ status: "REJECTED" });
    expect(identityFake.personIinOf(user.id)).toBe(IIN);
  });

  it("у человека есть сделка — новый ИИН отклоняется до identity и лимита; другое ФИО идёт только в подписанта", async () => {
    const user = await clientWithIin();
    const { dealId } = await makeDeal({ client: user });
    // Заказ завершён: с незаконченным анкету не подать вовсе (ADR-023).
    await finishDeal(dealId, "SPLIT_PAYOUT");
    identityFake.calls.length = 0;

    const e = await failure(registerExecutor(user, { ...ip, ownIin: NEW_IIN }));

    expect(e).toMatchObject({ code: "CONFLICT", message: person.locked, details: { fieldErrors: { ownIin: [person.locked] }, source: "person" } });
    expect(callsOf("correctPerson")).toHaveLength(0);
    expect(await db.rateLimitBucket.findUnique({ where: { key: `registration:user:${user.id}` } })).toBeNull();

    const { profileId } = await registerExecutor(user, ip);
    expect(callsOf("correctPerson")).toHaveLength(0);
    expect(await profileOf(profileId)).toMatchObject({ signerFullName: ip.signer.fullName, binIinLast4: last4(IIN) });
  });
});

describe("canCorrectIdentity: когда ФИО и ИИН ещё можно исправить самому", () => {
  it("нет анкеты и сделок — да; сделка с человеком (покупатель или мастер) — нет, отменённая до оферты — да", async () => {
    const f = await makeDeal();
    expect(await canCorrectIdentity((await makeClient()).id)).toBe(true);
    expect(await canCorrectIdentity(f.client.id)).toBe(false);
    await db.executorProfile.update({ where: { userId: f.executor.id }, data: { status: "REJECTED" } });
    expect(await canCorrectIdentity(f.executor.id)).toBe(false);

    await db.deal.update({ where: { id: f.dealId }, data: { status: "CANCELLED", signedAt: null } });
    expect(await canCorrectIdentity(f.client.id)).toBe(true);
    expect(await canCorrectIdentity(f.executor.id)).toBe(true);
    // Оферту подписали, потом сделку отменили: документ с этим ИИН остаётся.
    await db.deal.update({ where: { id: f.dealId }, data: { signedAt: new Date() } });
    expect(await canCorrectIdentity(f.client.id)).toBe(false);
  });

  it.each([
    ["PENDING", "PENDING", false],
    ["APPROVED", "PENDING", false],
    ["REJECTED", "PENDING", true],
    ["REJECTED", "REJECTED", true],
    ["REJECTED", "VERIFIED", false],
  ] as const)("анкета %s, документы %s — %s", async (status, kycStatus, want) => {
    const executor = await makeExecutor();
    await db.executorProfile.update({ where: { userId: executor.id }, data: { status, kycStatus } });
    expect(await canCorrectIdentity(executor.id)).toBe(want);
  });

  it("сделка создаётся одновременно с исправлением: исправление ждёт её и получает отказ — в оферте и в личности один ИИН", async () => {
    const user = await clientWithIin();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let started = () => {};
    const created = new Promise<void>((resolve) => (started = resolve));
    const deal = makeDeal({
      client: user,
      beforeCommit: async () => {
        started();
        await held;
      },
    });
    await created;
    // Сделки ещё не видно другим транзакциям: без блокировки проверка прошла бы.
    expect(await canCorrectIdentity(user.id)).toBe(true);
    let settled = false;
    const correcting = failure(inSession(user, () => correctPersonIdentity(user, { fullName: "Жумабаев Ерлан", iin: testIin("870304", 3, 61) }))).finally(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(settled).toBe(false);
    release();
    await deal;
    expect(await correcting).toMatchObject({ code: "CONFLICT", message: person.locked });
    expect(callsOf("correctPerson")).toHaveLength(0);
    expect(identityFake.personIinOf(user.id)).toBe(IIN);
  });

  it("документы на проверке в identity — person_locked у поля, которое меняли", async () => {
    const u = await clientWithIin();
    const { profileId } = await registerExecutor(u, selfEmployed);
    await db.executorProfile.update({ where: { id: profileId }, data: { status: "REJECTED" } });
    identityFake.setKycStatus(u.id, KycStatus.PENDING);
    const refused = (iin: string | null) => failure(inSession(u, () => correctPersonIdentity(u, { fullName: "Жумабаев Ерлан Маратович", iin })));
    expect((await refused(testIin("870304", 3, 61))).details?.["fieldErrors"]).toEqual({ iin: [person.locked] });
    expect((await refused(null)).details?.["fieldErrors"]).toEqual({ fullName: [person.locked] });
  });
});

describe("подписант договора — свойство профиля, а не аккаунта", () => {
  // Замер и согласие на договор — шаги сценариев до договора (флаг preContractFlows).
  withPreContractFlows();

  const accountOf = (userId: string) => db.user.findUniqueOrThrow({ where: { id: userId } });

  it("ТОО: ФИО директора — в профиле, ИИН директора — только в identity; аккаунт не меняется", async () => {
    const user = await smsUser();
    const { profileId } = await registerExecutor(user, too);

    expect(await profileOf(profileId)).toMatchObject({ signerFullName: "Тулегенов Бауыржан" });
    await expectNoPiiColumns(profileId);
    expect(identityFake.partyNumbersOf(user.id)?.signerIin).toBe(DIRECTOR_IIN);
    expect(await accountOf(user.id)).toMatchObject({ fullName: null, iinHash: null, iinEnc: null, iinLast4: null });
    // Свой ИИН мастера у ТОО не нужен: личность не записывается.
    expect(callsOf("recordPerson")).toHaveLength(0);
    const audit = await db.auditEvent.findMany({ where: { actorId: user.id } });
    expect(JSON.stringify(audit.map((a) => [a.before, a.after, a.meta]))).not.toContain(DIRECTOR_IIN);
  });

  it("ИП и самозанятый: подписывает владелец — ФИО в профиле, отдельного ИИН подписанта нет", async () => {
    const a = await clientWithIin();
    expect(await profileOf((await registerExecutor(a, ip)).profileId)).toMatchObject({ signerFullName: "Жумабаев Ерлан" });
    expect(identityFake.partyNumbersOf(a.id)?.signerIin).toBe("");
    const b = await clientWithIin(testIin("930114", 3, 24));
    expect(await profileOf((await registerExecutor(b, selfEmployed)).profileId)).toMatchObject({ signerFullName: "Ерлан Жумабаев" });
  });

  it("один директор у двух ТОО: оба регистрируются", async () => {
    const first = await smsUser();
    await registerExecutor(first, too);
    const second = await smsUser();
    await registerExecutor(second, { ...too, legalName: "ТОО «Шебер»", binIin: testBin("2101", 17) });
    expect([identityFake.partyNumbersOf(first.id)?.signerIin, identityFake.partyNumbersOf(second.id)?.signerIin]).toEqual([DIRECTOR_IIN, DIRECTOR_IIN]);
  });

  it("ИП берёт ИИН личности: номер identity не передаётся, в профиле — последние 4 цифры ИИН аккаунта (№26, №28, Ruling U)", async () => {
    const me = await clientWithIin();

    const { profileId } = await registerExecutor(me, ip);

    expect(await profileOf(profileId)).toMatchObject({ userId: me.id, binIinLast4: last4(IIN), status: "PENDING" });
    expect(callsOf("registerParty")[0].request).toMatchObject({ binIin: "" });
    expect(identityFake.partyNumbersOf(me.id)?.binIin).toBe(IIN);
    expect(await accountOf(me.id)).toMatchObject({ iinLast4: last4(IIN), roles: ["CLIENT", "EXECUTOR"] });
  });

  it("ИП без ИИН личности и без своего ИИН в анкете — ошибка у поля ownIin до identity", async () => {
    const e = await failure(registerExecutor(await smsUser(), ip));
    expect(e).toMatchObject({ code: "VALIDATION", details: { fieldErrors: { ownIin: [person.iinRequired] }, source: "person" } });
    expect(callsOf("registerParty")).toHaveLength(0);
    expect(await db.executorProfile.count()).toBe(0);
  });

  it("директор ТОО с ИИН заказчика в том же аккаунте регистрирует ТОО (№28)", async () => {
    const me = await clientWithIin(DIRECTOR_IIN);
    await registerExecutor(me, too);
    expect(identityFake.partyNumbersOf(me.id)?.signerIin).toBe(DIRECTOR_IIN);
  });

  it("исполнитель-ИП, ставший заказчиком, договор подписывает тем же ИИН; чужой аккаунт с этим ИИН указать не может", async () => {
    const me = await clientWithIin();
    const { profileId } = await registerExecutor(me, ip);
    // Мастер в деле не заказывает (ADR-023); заказывает тот, кому отказали.
    await db.executorProfile.update({ where: { id: profileId }, data: { status: "REJECTED" } });
    const m = await makeMeasured(me);

    await inSession(me, () => agreeToContract(me, { requestId: m.requestId, identity: { fullName: "Жумабаев Ерлан", iin: IIN } }));
    expect(await accountOf(me.id)).toMatchObject({ iinLast4: last4(IIN) });

    // Один ИИН заказчика — один аккаунт: для чужих правило остаётся.
    const other = await smsUser();
    const m2 = await makeMeasured(other);
    expect(await codeOf(inSession(other, () => agreeToContract(other, { requestId: m2.requestId, identity: { fullName: "Жумабаев Ерлан", iin: IIN } })))).toBe("CONFLICT");
  });

  it("чужой ИИН в анкете ТОО не мешает настоящему владельцу ИИН указать его перед договором", async () => {
    // Кто-то вписал в анкету ТОО ИИН заказчика как ИИН «директора».
    await registerExecutor(await smsUser(), too);
    const owner = await smsUser();
    const m = await makeMeasured(owner);

    await inSession(owner, () => agreeToContract(owner, { requestId: m.requestId, identity: { fullName: "Тулегенов Бауыржан", iin: DIRECTOR_IIN } }));
    expect(await accountOf(owner.id)).toMatchObject({ iinLast4: last4(DIRECTOR_IIN) });
  });
});

describe("почта и свой ИИН мастера — до лимита попыток", () => {
  const OWN_IIN = testIin("870304", 3, 61);
  const accountOf = (userId: string) => db.user.findUniqueOrThrow({ where: { id: userId } });
  const bucket = (userId: string) => db.rateLimitBucket.findUnique({ where: { key: `registration:user:${userId}` } });

  it("без подтверждённой почты — EMAIL_REQUIRED: попытка лимита не потрачена, identity не вызывается", async () => {
    const user = { ...(await clientWithIin()), emailVerified: false };

    const e = await failure(registerExecutor(user, selfEmployed));

    expect(e).toMatchObject({ code: "VALIDATION", message: t.emailRequired, details: { reason: "EMAIL_REQUIRED" } });
    expect(await bucket(user.id)).toBeNull();
    expect(identityFake.calls.filter((c) => ["grantRole", "registerParty", "recordPerson"].includes(c.method))).toHaveLength(0);
    expect(await db.executorProfile.count()).toBe(0);
  });

  it("анкета уже подана — «уже подали» раньше проверки почты", async () => {
    const user = await clientWithIin();
    await registerExecutor(user, selfEmployed);
    expect(await failure(registerExecutor({ ...user, role: "EXECUTOR", emailVerified: false }, selfEmployed))).toMatchObject({ message: t.alreadyRegistered });
  });

  it("самозанятый без ИИН личности и без своего ИИН — ошибка у ownIin, попытка лимита не потрачена", async () => {
    const user = await smsUser();
    const e = await failure(registerExecutor(user, selfEmployed));
    expect(isPersonError(e)).toBe(true);
    expect(e.details?.["fieldErrors"]).toEqual({ ownIin: [person.iinRequired] });
    expect(await bucket(user.id)).toBeNull();
  });

  it.each([
    ["самозанятый", selfEmployed],
    ["ИП", ip],
  ] as const)("%s без ИИН личности: свой ИИН из анкеты записан в личность (ФИО — подписант), затем роль и RegisterParty", async (_name, input) => {
    const user = await smsUser();

    const { profileId } = await registerExecutor(user, { ...input, ownIin: OWN_IIN });

    const order = identityFake.calls.map((c) => c.method).filter((m) => ["recordPerson", "grantRole", "registerParty"].includes(m));
    expect(order).toEqual(["recordPerson", "grantRole", "registerParty"]);
    expect(callsOf("recordPerson")[0].request).toMatchObject({ fullName: input.signer.fullName, iin: OWN_IIN });
    expect(identityFake.personIinOf(user.id)).toBe(OWN_IIN);
    expect(await accountOf(user.id)).toMatchObject({ fullName: input.signer.fullName, iinLast4: last4(OWN_IIN) });
    // RegisterParty берёт ИИН личности: person_missing нет, номер стороны — свой ИИН.
    expect(await profileOf(profileId)).toMatchObject({ status: "PENDING", binIinLast4: last4(OWN_IIN) });
    expect(identityFake.partyNumbersOf(user.id)?.binIin).toBe(OWN_IIN);
    const audit = await db.auditEvent.findMany({ where: { actorId: user.id } });
    expect(JSON.stringify(audit.map((a) => [a.before, a.after, a.meta]))).not.toContain(OWN_IIN);
  });

  it("ИИН личности уже есть, в анкете другой — личность исправлена (CorrectPerson), реквизиты — по новому ИИН", async () => {
    const user = await clientWithIin();
    const { profileId } = await registerExecutor(user, { ...ip, ownIin: OWN_IIN });
    expect(callsOf("recordPerson")).toHaveLength(0);
    expect(callsOf("correctPerson")[0].request).toMatchObject({ fullName: ip.signer.fullName, iin: OWN_IIN });
    expect(identityFake.partyNumbersOf(user.id)?.binIin).toBe(OWN_IIN);
    expect(await accountOf(user.id)).toMatchObject({ fullName: ip.signer.fullName, iinLast4: last4(OWN_IIN) });
    expect(await profileOf(profileId)).toMatchObject({ binIinLast4: last4(OWN_IIN) });
  });

  it("свой ИИН уже у другого человека (iin_taken) — у поля ownIin, не у ИИН директора; роль и реквизиты не тронуты", async () => {
    const owner = await clientWithIin(OWN_IIN);
    await inSession(owner, async () => undefined);
    const user = await smsUser();

    const e = await failure(registerExecutor(user, { ...selfEmployed, ownIin: OWN_IIN }));

    expect(e).toMatchObject({ code: "CONFLICT", message: person.iinTaken });
    expect(e.details?.["fieldErrors"]).toEqual({ ownIin: [person.iinTaken] });
    expect(isPersonError(e)).toBe(true);
    expect(callsOf("grantRole")).toHaveLength(0);
    expect(callsOf("registerParty")).toHaveLength(0);
  });

  it.each([
    ["SELF_EMPLOYED", selfEmployed, "legalName"],
    ["IP", ip, "ownerName"],
  ] as const)("%s: identity не принял ФИО — ошибка у поля, где ФИО вводится (%s)", async (_form, input, field) => {
    const user = await smsUser();
    await inSession(user, async () => undefined);
    identityFake.failNextWithCode("full_name_invalid");

    const e = await failure(registerExecutor(user, { ...input, ownIin: OWN_IIN }));

    expect(e.details?.["fieldErrors"]).toEqual({ [field]: [person.fullNameInvalid] });
    expect(isPersonError(e)).toBe(true);
  });
});

describe("reviewExecutorRegistration", () => {
  it("подтверждение: сегмент, дата проверки, аудит и уведомление исполнителю", async () => {
    const operator = await makeOperator();
    const ex = await makeExecutor({ status: "PENDING" });

    await reviewExecutorRegistration(operator, ex.executor.id, { approve: true, segment: "PREMIUM" });

    expect(await db.executorProfile.findUniqueOrThrow({ where: { id: ex.executor.id } })).toMatchObject({
      status: "APPROVED",
      segment: "PREMIUM",
      reviewedAt: expect.any(Date),
    });
    expect(await db.auditEvent.findFirstOrThrow({ where: { action: "executor.approved" } })).toMatchObject({
      actorId: operator.id,
      scope: `executor:${ex.executor.id}`,
      after: { status: "APPROVED", segment: "PREMIUM" },
    });
    expect(await db.notification.findMany({ where: { userId: ex.id } })).toEqual([expect.objectContaining({ kind: "registration.approved" })]);
  });

  it("отказ: причина сохраняется и приходит исполнителю", async () => {
    const operator = await makeOperator();
    const ex = await makeExecutor({ status: "PENDING" });

    await inSession(operator, () => reviewExecutorRegistration(operator, ex.executor.id, { approve: false, reason: "  Нет документов  " }));

    expect(await db.executorProfile.findUniqueOrThrow({ where: { id: ex.executor.id } })).toMatchObject({
      status: "REJECTED",
      rejectReason: "Нет документов",
    });
    const note = await db.notification.findFirstOrThrow({ where: { userId: ex.id } });
    expect(note).toMatchObject({ kind: "registration.rejected", link: "/register/executor" });
    expect(note.body).toContain("Нет документов");
  });

  it("отказ без причины — ошибка проверки", async () => {
    const ex = await makeExecutor({ status: "PENDING" });
    expect(await codeOf(reviewExecutorRegistration(await makeOperator(), ex.executor.id, { approve: false, reason: "  " }))).toBe("VALIDATION");
  });

  it("решает только оператор", async () => {
    const ex = await makeExecutor({ status: "PENDING" });
    expect(await codeOf(reviewExecutorRegistration(await makeClient(), ex.executor.id, { approve: true, segment: "ECONOMY" }))).toBe("FORBIDDEN");
    expect(await codeOf(reviewExecutorRegistration(ex, ex.executor.id, { approve: true, segment: "ECONOMY" }))).toBe("FORBIDDEN");
  });

  it("рассмотренную регистрацию повторно не меняет", async () => {
    const operator = await makeOperator();
    const ex = await makeExecutor({ status: "APPROVED" });

    expect(await codeOf(reviewExecutorRegistration(operator, ex.executor.id, { approve: false, reason: "передумали" }))).toBe("CONFLICT");
  });

  it("одновременные решения: проходит ровно одно", async () => {
    const operator = await makeOperator();
    const ex = await makeExecutor({ status: "PENDING" });

    const results = await inSession(operator, () =>
      Promise.allSettled([
        reviewExecutorRegistration(operator, ex.executor.id, { approve: true, segment: "ECONOMY" }),
        reviewExecutorRegistration(operator, ex.executor.id, { approve: false, reason: "дубль" }),
      ]),
    );

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.auditEvent.count({ where: { action: { in: ["executor.approved", "executor.rejected"] } } })).toBe(1);
  });

  it("неизвестный профиль — не найден", async () => {
    expect(await codeOf(reviewExecutorRegistration(await makeOperator(), "nope", { approve: true, segment: "ECONOMY" }))).toBe("NOT_FOUND");
  });
});
