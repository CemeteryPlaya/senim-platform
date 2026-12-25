import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db";
import { resetEnvCache } from "@/platform/env";
import { isAppError } from "@/platform/errors";
import { PermanentJobError, runDueJobs } from "@/platform/jobs";
import { makeClient, makeExecutor } from "../../../test/factories";
import { createSendSmsHandler, notify, notifyTemplate, openNotification, smsProvider, unreadCount, type SmsProvider } from "./index";

const smsHandlers = (send: SmsProvider["send"]) => ({ "notifications.sendSms": createSendSmsHandler(() => ({ name: "mock", send })) });

function recordingSms() {
  const sent: Parameters<SmsProvider["send"]>[0][] = [];
  const handlers = smsHandlers(async (input) => {
    sent.push(input);
    return { outcome: "sent", providerMessageId: `m${sent.length}` };
  });
  return { sent, handlers };
}

describe("notify с готовым текстом", () => {
  it("важный вид (как у шаблона с SMS) ставит задачу SMS, обычный — нет", async () => {
    const executor = await makeExecutor();
    await db.$transaction(async (tx) => {
      await notify(tx, { userId: executor.id, kind: "deal.ready", title: "Работа сдана", body: "…" });
      await notify(tx, { userId: executor.id, kind: "dispute.resolved", title: "Спор решён", body: "…" });
      await notify(tx, { userId: executor.id, kind: "chat.message", title: "Новое сообщение", body: "…" });
    });
    expect(await db.notification.count()).toBe(3);
    expect(await db.job.count({ where: { kind: "notifications.sendSms" } })).toBe(2);
  });
});

describe("notifyTemplate", () => {
  it("создаёт уведомление по шаблону в транзакции вызывающего", async () => {
    const client = await makeClient();
    await db.$transaction((tx) => notifyTemplate(tx, client.id, "offer.chosen", { requestId: "r1", requestTitle: "Шкаф-купе" }));
    const [n] = await db.notification.findMany({ where: { userId: client.id } });
    expect(n).toMatchObject({ kind: "offer.chosen", title: "Мастер выбран", link: "/requests/r1", readAt: null });
    expect(n!.body).toContain("«Шкаф-купе»");
    expect(await db.job.count()).toBe(0); // без SMS
  });

  it("откат транзакции откатывает и уведомление, и задачу SMS", async () => {
    const executor = await makeExecutor();
    await db
      .$transaction(async (tx) => {
        await notifyTemplate(tx, executor.id, "offer.accepted", { requestId: "r1", requestTitle: "Шкаф" });
        throw new Error("сбой после уведомления");
      })
      .catch(() => undefined);
    expect(await db.notification.count()).toBe(0);
    expect(await db.job.count()).toBe(0);
  });

  it("важное событие ставит одну задачу SMS; задача отправляет ровно одно SMS со ссылкой", async () => {
    const executor = await makeExecutor();
    await db.$transaction((tx) => notifyTemplate(tx, executor.id, "offer.accepted", { requestId: "r7", requestTitle: "Шкаф" }));
    const job = await db.job.findFirstOrThrow();
    expect(job).toMatchObject({ kind: "notifications.sendSms" });

    const { sent, handlers } = recordingSms();
    expect(await runDueJobs(handlers)).toMatchObject({ done: 1 });
    expect(await runDueJobs(handlers)).toMatchObject({ claimed: 0 });
    expect(sent).toHaveLength(1);
    // Номер сообщения — id уведомления в алфавите SMSC: латиница, цифры и «.-_», до 40 знаков.
    const { id } = await db.notification.findFirstOrThrow();
    expect(sent[0]).toMatchObject({ phone: executor.phone, messageId: `notification-${id}` });
    expect(sent[0]!.messageId).toMatch(/^[A-Za-z0-9._-]{1,40}$/);
    expect(sent[0]!.text).toMatch(/^ARNA: Ваше предложение выбрано\. http.+\/executor\/requests\/r7$/);
  });

  it("повтор задачи после сбоя передаёт тот же номер сообщения", async () => {
    const executor = await makeExecutor();
    await db.$transaction((tx) => notifyTemplate(tx, executor.id, "offer.accepted", { requestId: "r1", requestTitle: "Шкаф" }));
    const send = vi
      .fn<SmsProvider["send"]>()
      .mockRejectedValueOnce(new Error("SMSC отказал, код 9"))
      .mockResolvedValueOnce({ outcome: "sent", providerMessageId: "m1" });
    expect(await runDueJobs(smsHandlers(send))).toMatchObject({ retried: 1 });
    await db.job.updateMany({ data: { runAt: new Date(0) } });
    expect(await runDueJobs(smsHandlers(send))).toMatchObject({ done: 1 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(new Set(send.mock.calls.map(([sms]) => sms.messageId)).size).toBe(1);
  });

  it("испорченная задача — ошибка проверки (VALIDATION), а не сырой ZodError", async () => {
    const { handlers } = recordingSms();
    const ctx = { jobId: "j", attempt: 1, log: (await import("@/platform/logger")).logger };
    await expect(handlers["notifications.sendSms"]({ notificationId: "" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("заблокированному пользователю SMS не уходит", async () => {
    const executor = await makeExecutor();
    await db.$transaction((tx) => notifyTemplate(tx, executor.id, "registration.rejected", { reason: "Фото не ваши." }));
    await db.user.update({ where: { id: executor.id }, data: { blockedAt: new Date() } });
    const { sent, handlers } = recordingSms();
    expect(await runDueJobs(handlers)).toMatchObject({ done: 1 });
    expect(sent).toHaveLength(0);
  });

  it("испорченная задача не отправляет SMS и падает (видна в журнале задач)", async () => {
    const { sent, handlers } = recordingSms();
    const handler = handlers["notifications.sendSms"];
    const log = (await import("@/platform/logger")).logger;
    await expect(handler({ nope: 1 }, { jobId: "j", attempt: 1, log })).rejects.toThrow();
    expect(sent).toHaveLength(0);
  });
});

describe("исход отправки SMS", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Одно важное уведомление, один проход очереди с таким ответом шлюза. */
  async function deliver(send: SmsProvider["send"]) {
    const journal: unknown[] = [];
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((line: unknown) => void journal.push(JSON.parse(String(line))));
    }
    const executor = await makeExecutor();
    await db.$transaction((tx) => notifyTemplate(tx, executor.id, "offer.accepted", { requestId: "r1", requestTitle: "Шкаф" }));
    const { id: notificationId } = await db.notification.findFirstOrThrow();
    const summary = await runDueJobs(smsHandlers(send));
    return { summary, notificationId, journal, job: await db.job.findFirstOrThrow() };
  }

  it("номер не принимает SMS — задача закрыта без повтора, WARN с кодом", async () => {
    const { summary, notificationId, journal, job } = await deliver(async () => ({ outcome: "undeliverable", smscError: 7 }));
    expect(summary).toMatchObject({ done: 1, retried: 0, failed: 0 });
    expect(job.status).toBe("DONE");
    expect(journal).toContainEqual(expect.objectContaining({ level: "warn", msg: "sms.undeliverable", notificationId, smsc_error: 7 }));
  });

  it("неясно, дошла ли SMS, — задача закрыта без повтора (вторая такая же хуже), WARN с причиной", async () => {
    const { summary, notificationId, journal, job } = await deliver(async () => ({ outcome: "unclear", reason: "no_answer: TimeoutError" }));
    expect(summary).toMatchObject({ done: 1, retried: 0, failed: 0 });
    expect(job.status).toBe("DONE");
    expect(journal).toContainEqual(expect.objectContaining({ level: "warn", msg: "sms.unclear", notificationId, reason: "no_answer: TimeoutError" }));
  });

  /** Прошло больше 10 минут: незакрытую задачу снова берёт очередь. */
  async function nextPassAfterHang(send: SmsProvider["send"]) {
    await db.job.updateMany({ data: { lockedAt: new Date(Date.now() - 11 * 60_000) } });
    return runDueJobs(smsHandlers(send));
  }

  it("SMS ушла, а запись об этом не прошла — второй такой же нет", async () => {
    const send = vi.fn<SmsProvider["send"]>(async () => ({ outcome: "sent", providerMessageId: "m1" }));
    const update = vi.spyOn(db.job, "update").mockRejectedValueOnce(new Error("statement timeout"));
    const { summary, notificationId, journal, job } = await deliver(send);
    update.mockRestore();
    expect(summary).toMatchObject({ claimed: 1, done: 0, retried: 0, failed: 0 });
    expect(job.status).toBe("RUNNING");

    expect(await nextPassAfterHang(send)).toMatchObject({ claimed: 1, done: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await db.job.findFirstOrThrow()).toMatchObject({ status: "DONE", lastError: null });
    expect(journal).toContainEqual(expect.objectContaining({ level: "warn", msg: "sms.unclear", notificationId, reason: "interrupted" }));
  });

  it("процесс убит во время вызова шлюза — второй такой же SMS нет", async () => {
    // Вызов, который не вернулся: состояние задачи — как у убитого процесса. Его обещание тест не ждёт.
    const hung = vi.fn<SmsProvider["send"]>(() => new Promise<never>(() => {}));
    void deliver(hung);
    await vi.waitFor(() => expect(hung).toHaveBeenCalledTimes(1), { timeout: 5000 });

    const send = vi.fn<SmsProvider["send"]>(async () => ({ outcome: "sent", providerMessageId: "m2" }));
    expect(await nextPassAfterHang(send)).toMatchObject({ claimed: 1, done: 1 });
    expect(send).not.toHaveBeenCalled();
  });

  it("постоянный отказ шлюза — FAILED с первой попытки и ERROR", async () => {
    const { summary, journal, job } = await deliver(async () => Promise.reject(new PermanentJobError("SMSC отказал, код 6")));
    expect(summary).toMatchObject({ done: 0, retried: 0, failed: 1 });
    expect(job).toMatchObject({ status: "FAILED", attempts: 1, lastError: "SMSC отказал, код 6" });
    expect(journal).toContainEqual(expect.objectContaining({ level: "error", msg: "job failed" }));
  });

  it("обычный отказ — повтор по расписанию очереди", async () => {
    const { summary, job } = await deliver(async () => Promise.reject(new Error("SMSC отказал, код 3")));
    expect(summary).toMatchObject({ done: 0, retried: 1, failed: 0 });
    expect(job).toMatchObject({ status: "PENDING", attempts: 1, lastError: "SMSC отказал, код 3" });
  });
});

describe("smsProvider: выбор по переменным", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetEnvCache();
  });

  it("по умолчанию — заглушка", () => {
    expect(smsProvider().name).toBe("mock");
  });

  it("smsc — адрес, ключ и имя отправителя из переменных", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => Response.json({ id: "n-1", cnt: 1 }));
    vi.stubGlobal("fetch", fetchFn);
    vi.stubEnv("SMS_PROVIDER", "smsc");
    vi.stubEnv("SMSC_API_KEY", "kluch");
    vi.stubEnv("SMSC_SENDER", "ARNA");
    vi.stubEnv("SMSC_BASE_URL", "https://smsc.example");
    resetEnvCache();

    const provider = smsProvider();
    expect(provider.name).toBe("smsc");
    expect(await provider.send({ phone: "+77001234567", text: "Работа сдана", messageId: "notification-n1" })).toEqual({ outcome: "sent", providerMessageId: "n-1" });

    const [url, init] = fetchFn.mock.calls[0]!;
    expect(String(url)).toBe("https://smsc.example/sys/send.php");
    expect(new URLSearchParams(String(init?.body)).get("apikey")).toBe("kluch");
    expect(new URLSearchParams(String(init?.body)).get("sender")).toBe("ARNA");
  });
});

describe("openNotification", () => {
  it("отмечает своё уведомление прочитанным и отдаёт внутреннюю ссылку", async () => {
    const client = await makeClient();
    await db.$transaction((tx) => notifyTemplate(tx, client.id, "offer.chosen", { requestId: "r1", requestTitle: "Шкаф" }));
    const n = await db.notification.findFirstOrThrow();
    expect(await unreadCount(client.id)).toBe(1);
    expect(await openNotification(client, n.id)).toBe("/requests/r1");
    expect(await unreadCount(client.id)).toBe(0);
    expect(await openNotification(client, n.id)).toBe("/requests/r1"); // повтор безопасен
  });

  it("чужое уведомление — не найдено; внешняя ссылка не используется", async () => {
    const client = await makeClient();
    const other = await makeClient();
    const n = await db.notification.create({ data: { userId: client.id, kind: "x", title: "t", body: "b", link: "https://evil.example" } });
    const e = await openNotification(other, n.id).catch((err: unknown) => err);
    expect(isAppError(e) && e.code).toBe("NOT_FOUND");
    expect(await openNotification(client, n.id)).toBe("/notifications");
    const protocolRelative = await db.notification.create({ data: { userId: client.id, kind: "x", title: "t", body: "b", link: "//evil.example" } });
    expect(await openNotification(client, protocolRelative.id)).toBe("/notifications");
  });
});
