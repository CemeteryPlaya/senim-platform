import { vi } from "vitest";
import { sha256Hex } from "@/platform/crypto";
// Прямой импорт файла, а не index.ts: порт SIGEX — внутренность модуля documents, наружу он не экспортируется.
// eslint-disable-next-line no-restricted-imports
import type { SigexClient, SigexOperation, SigexSignatureItem } from "@/modules/documents/providers/sigex-client";

/** Подделка SIGEX для тестов подписи: форматы — спека запуска в prod, §2. Живой сервис тесты не вызывают. */

const YEAR = 365 * 86_400_000;
export const SIGEX_ISSUER = "C=KZ,CN=ҰЛТТЫҚ КУӘЛАНДЫРУШЫ ОРТАЛЫҚ (RSA) 2022";
export const SIGEX_MOBILE_LINK = "https://m.egov.kz/mobileSign/?link=x";

/** Годная подпись физлица; `over` портит отдельные поля (в ответе SIGEX их может и не быть). */
export function sigexItem(signId: number, iin: string, over: Record<string, unknown> = {}): SigexSignatureItem {
  const now = Date.now();
  return {
    signId,
    userId: `IIN${iin}`,
    businessId: "",
    subjectStructure: [[{ oid: "2.5.4.3", value: "САПАРОВА АЙГЕРИМ" }], [{ oid: "2.5.4.5", value: `IIN${iin}` }]],
    serialNumber: "4f".repeat(20),
    issuer: SIGEX_ISSUER,
    from: now - YEAR,
    until: now + YEAR,
    storedAt: now,
    tsp: { timeStamp: now },
    ocsp: { certStatus: "good" },
    ...over,
  };
}

/** SIGEX в памяти: документы sx1, sx2, …; операция QR — `op1`, `op2`, …; подписи и исход операции задаёт тест. */
export function fakeSigex() {
  let documents = 0;
  let operations = 0;
  const state: { signatures: SigexSignatureItem[]; operation: SigexOperation } = { signatures: [], operation: { status: "pending" } };
  const client = {
    register: vi.fn<SigexClient["register"]>(async () => ({ sigexDocumentId: `sx${++documents}` })),
    uploadData: vi.fn<SigexClient["uploadData"]>(async ({ pdf }) => ({ sha256: sha256Hex(pdf) })),
    startEgovQr: vi.fn<SigexClient["startEgovQr"]>(async () => ({
      operationId: `op${++operations}`,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      qrPng: "iVBORw0KGgo=",
      mobileLink: SIGEX_MOBILE_LINK,
    })),
    operation: vi.fn<SigexClient["operation"]>(async () => state.operation),
    signatures: vi.fn<SigexClient["signatures"]>(async () => state.signatures),
    cms: vi.fn<SigexClient["cms"]>(async ({ signId }) => sigexCms(state.signatures.find((s) => s.signId === signId)?.userId ?? "")),
  } satisfies SigexClient;
  /** Человек подписал в eGov Mobile: подпись есть у SIGEX, операция завершена. */
  const sign = (item: SigexSignatureItem) => {
    state.signatures.push(item);
    state.operation = { status: "signed", signId: item.signId };
  };
  return { client, state, sign };
}

/** «CMS» подделки: как настоящая, несёт сертификат с ИИН. */
export const sigexCms = (userId: string) => Buffer.from(`cms with certificate of ${userId}`).toString("base64");
