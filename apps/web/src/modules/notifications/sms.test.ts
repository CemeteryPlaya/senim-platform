import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PermanentJobError } from "@/platform/jobs";
import { createSmscProvider, mockSmsProvider } from "./sms";

const KEY = "kluch-smsc-9f3b";
const PHONE = "+77001234567";
const TEXT = "ARNA: Работа сдана. https://arna.example/deals/42";
const MESSAGE = { phone: PHONE, text: TEXT, messageId: "notification-cmj1a2b3c4d5e6f7g8h9i0j1k" };
const config = { baseUrl: "https://smsc.example", apiKey: KEY };

/** Журнал теста: ключа, номера и текста в нём быть не должно ни при каком исходе. */
let journal: string[] = [];

beforeEach(() => {
  journal = [];
  for (const method of ["log", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((line: unknown) => void journal.push(String(line)));
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

const answering = (body: string | object, status = 200): typeof fetch => {
  return async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
};

/** Так падает настоящий fetch: TypeError, а код — у причины. */
const failing = (code: string): typeof fetch => {
  return async () => {
    throw new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
  };
};

const send = (fetchFn?: typeof fetch, baseUrl = config.baseUrl) => createSmscProvider({ ...config, baseUrl }, fetchFn).send(MESSAGE);

/** Ошибка отправки со всеми причинами — в ней ни ключа, ни номера, ни текста. */
async function refusal(sending: Promise<unknown>): Promise<Error> {
  const error = await sending.then(
    (result) => new Error(`отказа нет: ${JSON.stringify(result)}`),
    (e: unknown) => e,
  );
  if (!(error instanceof Error)) throw new Error("брошена не ошибка");
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    expectNoSecrets(`${e.message}\n${e.stack}\n${JSON.stringify(e)}`);
  }
  return error;
}

function expectNoSecrets(text: string) {
  for (const secret of [KEY, PHONE, PHONE.slice(1), encodeURIComponent(PHONE), "Работа сдана"]) expect(text).not.toContain(secret);
}

describe("SMSC: запрос", () => {
  it("POST с ключом, номером и текстом в теле — в адресе ничего нет", async () => {
    const fetchFn = vi.fn(answering({ id: 1, cnt: 1 }));
    await send(fetchFn);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(String(url)).toBe("https://smsc.example/sys/send.php");
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    if (!(init?.body instanceof URLSearchParams)) throw new Error("тело — не поля формы");
    expect(Object.fromEntries(init.body)).toEqual({
      apikey: KEY,
      phones: PHONE,
      mes: TEXT,
      charset: "utf-8",
      fmt: "3",
      id: MESSAGE.messageId,
      maxsms: "3",
    });
  });

  it("имя отправителя уходит, только если оно задано", async () => {
    const fetchFn = vi.fn(answering({ id: 1, cnt: 1 }));
    await createSmscProvider({ ...config, sender: "ARNA" }, fetchFn).send(MESSAGE);
    expect((fetchFn.mock.calls[0]![1]!.body as URLSearchParams).get("sender")).toBe("ARNA");
  });
});

describe("SMSC: ответ", () => {
  it.each([{ id: 1234, cnt: 1 }, { id: "1234", cnt: 1 }, { error_code: 0, id: 1234 }])("%j — принято", async (answer) => {
    expect(await send(answering(answer))).toEqual({ outcome: "sent", providerMessageId: "1234" });
    expect(journal).toEqual([]);
  });

  it.each([7, 8] as const)("код %i — номер не принимает SMS (id в ответе не делает его успехом)", async (code) => {
    expect(await send(answering({ error: `плохой номер ${PHONE}`, error_code: code, id: 1234 }))).toEqual({ outcome: "undeliverable", smscError: code });
  });

  it.each([1, 5, 6])("код %i — повтор не поможет: PermanentJobError", async (code) => {
    const error = await refusal(send(answering({ error: `запрет ${PHONE}`, error_code: code, ...(code === 6 && { id: 1234 }) })));
    expect(error).toBeInstanceOf(PermanentJobError);
    expect(error.message).toContain(String(code));
  });

  // 10 — код, которого в документации нет: SMSC сообщил об ошибке, значит SMS не принята.
  it.each([2, 3, 4, 9, 10, "3"])("код %j — обычная ошибка, повторит очередь", async (code) => {
    const error = await refusal(send(answering({ error: `отказ ${PHONE}`, error_code: code, id: 1234 })));
    expect(error).not.toBeInstanceOf(PermanentJobError);
    expect(error.message).toContain(String(code));
  });

  it("описание ошибки в windows-1251 не мешает прочитать код", async () => {
    const cp1251 = Buffer.from('{"error":"\xee\xf8\xe8\xe1\xea\xe0","error_code":6}', "latin1");
    expect(await refusal(send(async () => new Response(cp1251)))).toBeInstanceOf(PermanentJobError);
  });

  it("отказ пишется в журнал кодом и номером сообщения — без ключа, номера и слов SMSC", async () => {
    await refusal(send(answering({ error: `запрещено для ${PHONE}`, error_code: 6, id: 1234 })));
    expect(journal.map((line) => JSON.parse(line) as unknown)).toMatchObject([
      { level: "warn", msg: "sms.refused", messageId: MESSAGE.messageId, smsc_error: 6 },
    ]);
    expectNoSecrets(journal.join("\n"));
    expect(journal.join("\n")).not.toContain("запрещено");
  });

  it.each([302, 403, 500, 503])("HTTP %i — обычная ошибка, даже если тело похоже на успех", async (status) => {
    const error = await refusal(send(answering({ id: 1234, cnt: 1 }, status)));
    expect(error).not.toBeInstanceOf(PermanentJobError);
    expect(error.message).toContain(String(status));
  });

  it.each([
    ["страница вместо JSON", "<html><body>OK</body></html>"],
    ["пустое тело", ""],
    ["null", "null"],
    ["массив", "[]"],
    ["ни id, ни кода", "{}"],
    ["пустой id", '{"id":""}'],
    ["код не число", '{"error_code":"abc","id":1234}'],
    ["больше 64 КБ", JSON.stringify({ id: 1234, cnt: 1, pad: "x".repeat(64 * 1024) })],
  ])("%s — неясно, а не «принято»", async (_name, body) => {
    expect(await send(answering(body))).toEqual({ outcome: "unclear", reason: expect.any(String) });
  });
});

describe("SMSC: сеть", () => {
  it.each([
    "ENOTFOUND",
    "EAI_AGAIN",
    "ECONNREFUSED",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "ETIMEDOUT",
    "UND_ERR_CONNECT_TIMEOUT",
    // Ошибки сертификата: запрос не ушёл.
    "CERT_HAS_EXPIRED",
    "DEPTH_ZERO_SELF_SIGNED_CERT",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    "ERR_TLS_CERT_ALTNAME_INVALID",
  ])("%s — соединения не было: обычная ошибка с кодом причины", async (code) => {
    const error = await refusal(send(failing(code)));
    expect(error).not.toBeInstanceOf(PermanentJobError);
    expect(error.message).toContain(code);
  });

  it.each(["ECONNRESET", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "ERR_SSL_WRONG_VERSION_NUMBER"])("%s — неясно, код — в причине", async (code) => {
    expect(await send(failing(code))).toEqual({ outcome: "unclear", reason: expect.stringContaining(code) });
  });

  describe("настоящий fetch", () => {
    const servers: ReturnType<typeof createServer>[] = [];
    async function listen(handler: RequestListener): Promise<string> {
      const server = createServer(handler);
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    }
    async function close(server: ReturnType<typeof createServer>) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    afterEach(async () => {
      await Promise.all(servers.splice(0).map(close));
    });

    it("форма доходит как application/x-www-form-urlencoded", async () => {
      const got: { type?: string; url?: string; body: string }[] = [];
      const baseUrl = await listen(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += String(chunk);
        got.push({ type: req.headers["content-type"], url: req.url, body });
        res.end('{"id":"n-1","cnt":2}');
      });
      expect(await send(undefined, baseUrl)).toEqual({ outcome: "sent", providerMessageId: "n-1" });
      expect(got).toHaveLength(1);
      expect(got[0]).toMatchObject({ type: expect.stringMatching(/^application\/x-www-form-urlencoded/), url: "/sys/send.php" });
      expect(new URLSearchParams(got[0]!.body).get("phones")).toBe(PHONE);
    });

    it("принял запрос и молчит — через 15 секунд неясно", async () => {
      const deadline = new AbortController();
      const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
      const baseUrl = await listen(() => deadline.abort(new DOMException("срок вышел", "TimeoutError")));
      expect(await send(undefined, baseUrl)).toEqual({ outcome: "unclear", reason: expect.stringContaining("TimeoutError") });
      expect(timeout.mock.calls).toEqual([[15_000]]);
    });

    it("оборвал соединение без ответа и посреди ответа — неясно", async () => {
      const silent = await listen((_req, res) => void res.destroy());
      expect(await send(undefined, silent)).toMatchObject({ outcome: "unclear" });
      const half = await listen((_req, res) => {
        res.writeHead(200, { "content-length": "100" });
        res.write('{"id":1', () => res.destroy());
      });
      expect(await send(undefined, half)).toMatchObject({ outcome: "unclear" });
    });

    it("порт закрыт — соединения не было: обычная ошибка", async () => {
      const baseUrl = await listen(() => {});
      await close(servers.pop()!);
      const error = await refusal(send(undefined, baseUrl));
      expect(error).not.toBeInstanceOf(PermanentJobError);
      expect(error.message).toContain("ECONNREFUSED");
    });

    it("перенаправление — отказ: ключ и номер на другой адрес не уходят", async () => {
      const second = vi.fn<RequestListener>((_req, res) => void res.end('{"id":1,"cnt":1}'));
      const target = await listen(second);
      const baseUrl = await listen((_req, res) => void res.writeHead(307, { location: `${target}/sys/send.php` }).end());
      expect((await refusal(send(undefined, baseUrl))).message).toContain("307");
      expect(second).not.toHaveBeenCalled();
    });
  });
});

describe("SMS-заглушка", () => {
  it("пишет в лог только длину текста и хвост номера — без кода и номера целиком", async () => {
    expect(await mockSmsProvider.send({ phone: PHONE, text: "Код входа: 482913", messageId: "notification-n1" })).toEqual({
      outcome: "sent",
      providerMessageId: "mock-notification-n1",
    });

    expect(journal).toHaveLength(1);
    expect(journal[0]).toContain("sms.mock.sent");
    expect(journal[0]).not.toContain("482913");
    expect(journal[0]).not.toContain("+7700123");
    expect(JSON.parse(journal[0]!)).toMatchObject({ length: 17, toLast4: "4567" });
  });
});
