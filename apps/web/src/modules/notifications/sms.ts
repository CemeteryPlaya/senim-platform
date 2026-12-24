import { z } from "zod";
import { PermanentJobError } from "@/platform/jobs";
import { logger } from "@/platform/logger";

/** Итог отправки. Отказ, при котором SMS точно не ушла, — исключение: обычную ошибку повторит очередь, PermanentJobError — нет. */
export type SmsResult =
  | { outcome: "sent"; providerMessageId: string }
  /** Номер не принимает SMS: повтор не поможет, и это не сбой платформы. */
  | { outcome: "undeliverable"; smscError: 7 | 8 }
  /** Запрос ушёл, но ответа нет или он не разобран: SMS могла дойти, а повтор дал бы вторую. */
  | { outcome: "unclear"; reason: string };

/** SMS о важных событиях: mock пишет в лог, smsc — SMSC.kz. Код входа отправляет identity, не web. */
export interface SmsProvider {
  readonly name: "mock" | "smsc";
  /** messageId — номер сообщения у шлюза: латиница, цифры и «.-_», до 40 знаков. */
  send(input: { phone: string; text: string; messageId: string }): Promise<SmsResult>;
}

export const mockSmsProvider: SmsProvider = {
  name: "mock",
  async send({ phone, text, messageId }) {
    // Ни текст, ни номер целиком в лог не попадают: только длина и последние 4 цифры.
    logger.info("sms.mock.sent", { length: text.length, toLast4: phone.slice(-4) });
    return { outcome: "sent", providerMessageId: `mock-${messageId}` };
  },
};

export type SmscConfig = { baseUrl: string; apiKey: string; sender?: string };

/** Срок всего вызова. Больше срока соединения у fetch (10 с): иначе «адрес не отвечает» неотличим от «принял и молчит». */
const CALL_TIMEOUT_MS = 15_000;
/** Ответ SMSC — сотня байт: длиннее предела отвечает не он. */
const MAX_ANSWER_BYTES = 64 * 1024;

/** Соединения не было — запрос не ушёл, повтор не даст вторую SMS. */
const NOT_CONNECTED = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  // Отказ в проверке сертификата (https://nodejs.org/api/tls.html, X509 certificate error codes).
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "HOSTNAME_MISMATCH",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_REVOKED",
  "CERT_REJECTED",
  "CERT_UNTRUSTED",
  "CERT_CHAIN_TOO_LONG",
  "CERT_SIGNATURE_FAILURE",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY",
  "UNABLE_TO_DECRYPT_CERT_SIGNATURE",
  "ERROR_IN_CERT_NOT_BEFORE_FIELD",
  "ERROR_IN_CERT_NOT_AFTER_FIELD",
  "INVALID_CA",
  "INVALID_PURPOSE",
  "PATH_LENGTH_EXCEEDED",
]);

/**
 * Ответ fmt=3: {"id","cnt"} или {"error","error_code"}; у ошибок 3, 6, 7, 8 есть и id. Числа бывают строками. Разбор — тот
 * же, что у identity (services/identity/internal/smsc.go).
 */
const answerSchema = z.object({
  id: z.union([z.number(), z.string().min(1)]).optional(),
  error_code: z.coerce.number().int().optional(),
});

/** Ошибка в параметрах (1, 5), запрещённый текст или имя отправителя (6): тот же запрос получит тот же отказ. */
const PERMANENT_REFUSALS = new Set([1, 5, 6]);

/**
 * Отправка через SMSC.kz (https://smsc.kz/api/http/). Ключ, номер, текст и слова из ответа (в них бывает номер) не попадают
 * ни в адрес, ни в журнал, ни в ошибку: только код.
 */
export function createSmscProvider(config: SmscConfig, fetchFn: typeof fetch = fetch): SmsProvider {
  return {
    name: "smsc",
    async send({ phone, text, messageId }) {
      const form = new URLSearchParams({ apikey: config.apiKey, phones: phone, mes: text, charset: "utf-8", fmt: "3", id: messageId, maxsms: "3" });
      if (config.sender) form.set("sender", config.sender);

      let response: Response;
      try {
        response = await fetchFn(new URL("/sys/send.php", config.baseUrl), {
          method: "POST",
          body: form,
          redirect: "manual",
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        });
      } catch (e) {
        const failure = failureName(e);
        if (NOT_CONNECTED.has(failure)) throw new Error(`SMSC недоступен: ${failure}`, { cause: e });
        return { outcome: "unclear", reason: `no_answer: ${failure}` };
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`SMSC ответил ${response.status}`);
      }

      let answer: z.infer<typeof answerSchema>;
      try {
        answer = answerSchema.parse(JSON.parse(await readAnswer(response)));
      } catch (e) {
        return { outcome: "unclear", reason: `bad_answer: ${failureName(e)}` };
      }
      if (answer.error_code) return refused(answer.error_code, messageId);
      if (answer.id === undefined) return { outcome: "unclear", reason: "bad_answer: no id" };
      return { outcome: "sent", providerMessageId: String(answer.id) };
    },
  };
}

function refused(code: number, messageId: string): SmsResult {
  if (code === 7 || code === 8) return { outcome: "undeliverable", smscError: code };
  // Поле — не «…code»: значения таких полей логгер скрывает.
  logger.warn("sms.refused", { messageId, smsc_error: code });
  const message = `SMSC отказал, код ${code}`;
  throw PERMANENT_REFUSALS.has(code) ? new PermanentJobError(message) : new Error(message);
}

async function readAnswer(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.byteLength;
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel();
      throw new RangeError(`ответ длиннее ${MAX_ANSWER_BYTES} байт`);
    }
    chunks.push(value);
  }
}

/** Чем назвать сбой: код сети fetch держит в cause. Текст ошибки не берём — в нём бывает кусок ответа. */
function failureName(e: unknown): string {
  const error = e instanceof Error && e.cause instanceof Error ? e.cause : e;
  if (!(error instanceof Error)) return typeof error;
  return "code" in error && typeof error.code === "string" ? error.code : error.name;
}
