# Запуск в prod: SIGEX и боевой режим стенда — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** подпись оферты и акта через SIGEX (eGov Mobile) в web и боевой режим `senim init --prod` для VPS.

**Architecture:** web регистрирует документ у SIGEX без подписи (mTLS), запускает подпись коротким `egovQr`, читает
статус коротким `GET`; провайдер без состояния, регистрация — в `Document`. VPS-комплект раскладывается на общий
compose и два режима; режим закреплён в каталоге, манифесте копии и базе web.

**Tech Stack:** Next.js 16, Prisma 7, vitest, `node:https`; Go 1.27.5 (`tools/standinit`, `pkg/outbox`, `identity`);
POSIX sh (`deploy/vps/senim`), docker compose.

**Spec:** `docs/superpowers/specs/2026-12-17-prod-launch-design.md` (редакция 3). Разделы спеки ниже — «§N».

## Global Constraints

- CLAUDE.md корня и `apps/web/CLAUDE.md` обязательны: тексты интерфейса только из `ru` (клиентский код — листовые модули
  `@/i18n/ru/<зона>`), без `any`, без `console.log` (только `logger`), вход сервера — zod, затем `requireUser`,
  изменения документа — в `transaction()` с `recordAudit()` в той же транзакции, конкурентное — условный `UPDATE` с
  проверкой числа строк.
- Внешние вызовы SIGEX — никогда внутри транзакции или под блокировкой строки (§3.3).
- Ответ SIGEX с полем `message` — ошибка при любом HTTP-коде (§2). В журнал — только `requestID`, `message`, имя
  операции; тела ответов не логируются.
- mTLS: `minVersion: "TLSv1.3"`, проверка сертификата сервера включена (`rejectUnauthorized` не трогать).
- ИИН: в `Signature.certSubject` только ФИО; CMS — `encryptPii`; в интерфейсе и отчётах — последние 4 символа.
- Значения: `SIGEX_BASE_URL` по умолчанию `https://sigex.kz:10443`; `SIGEX_TEMP_STORAGE_DAYS` 2–60, умолчание 14;
  `SIGEX_MAX_REGISTRATIONS_PER_DEAL` 2–20, умолчание 4; захват регистрации 30 с; предупреждение квоты на 32-й
  регистрации за календарный месяц; бюджет «Начать» 25 с, «Я подписал» 15 с; `IDENTITY_STREAM_MAX_AGE` умолчание
  30 суток, не меньше 7 суток.
- Грамматика сессии sigex: `^sx1\.([A-Za-z0-9]{1,64})\.(op\.[A-Za-z0-9_-]{1,128}|sign\.\d{1,18})$`.
- OID sha256 в `digests`: `2.16.840.1.101.3.4.2.1`; `userId` SIGEX — `IIN` + 12 цифр.
- Слова «комиссия», «эскроу» в интерфейсе покупателя и мастера запрещены (сторож есть).
- Сертификаты и ключи в репозиторий не коммитятся (`*.pem`, `*.key` — хуки агента их и не пропустят); тестовые TLS —
  не нужны: клиент тестируется с поддельным транспортом.
- Тестовые базы — только `senim_v2web_test` / `senim_v2web_e2e` на 5442; порты 3000, 3100, 3110, 5440, 5442 не
  занимать; `npm run db:up` не запускать.
- Проверки: web — `npm --prefix apps/web run typecheck`, `lint`, точечные `npx vitest run <файл>`; Go —
  `go vet ./...`, `go tool golangci-lint run ./...`, `go test ./<пакет>/...` (тесты с Docker локально не идут — их
  гоняет CI). Строка запуска vitest — из памяти проекта: из `apps/web`, путь `d:` как в `feedback-vitest-drive-letter`.
- Коммиты — Conventional Commits по-русски, тело «почему / что / как проверено», трейлер
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; LF, UTF-8.

## Review Focus

1. Акт с фото сдачи больше 5 МБ (предел QR бесплатного тарифа SIGEX) — понятный отказ до регистрации, квота не
   тратится (Task 3, тест `refuses oversize pdf before registering`).
2. SIGEX или прокси отвечает не-JSON (HTML 502, пустое тело) — ошибка «SIGEX недоступен», не падение разбора
   (Task 1, тест `non-json body is unavailable`).
3. У подписанта нет ИИН в identity — отказ «нет ИИН» до регистрации, квота не тратится (Task 4, тест
   `no registration when signer iin missing`).
4. Сделка уже не на шаге подписи (отменена, оферта заключена) — «Начать» отказывает до регистрации (Task 4, тест
   `no registration when deal not signable`).
5. Человек нажал «Я подписал» по сессии мока после переключения провайдера на sigex (или наоборот) — «сессия
   устарела», без записи (Task 4, тест `foreign session format is stale`).

---

### Task 1: HTTP-клиент SIGEX и разбор DN

**Files:**
- Create: `apps/web/src/modules/documents/providers/sigex-client.ts`
- Create: `apps/web/src/modules/documents/providers/sigex-dn.ts`
- Test: `apps/web/src/modules/documents/providers/sigex-client.test.ts`, `.../sigex-dn.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // sigex-client.ts
  export type SigexTransport = (req: { method: "GET" | "POST"; path: string; json?: unknown; bytes?: Uint8Array; signal: AbortSignal }) => Promise<{ status: number; body: string }>;
  export class SigexError extends Error { constructor(readonly kind: "rejected" | "unavailable" | "timeout", readonly sigexMessage?: string, readonly requestId?: string) }
  export type SigexSignatureItem = { signId: number; userId: string; businessId: string; subjectStructure: { oid: string; value: string }[][]; serialNumber: string; issuer: string; from: number; until: number; storedAt: number; tsp?: { timeStamp: number }; ocsp?: { certStatus: string } };
  export type SigexOperation = { status: "pending" } | { status: "signed"; signId: number } | { status: "failed"; reason: "canceled" | "expired" | "error" };
  export interface SigexClient {
    register(input: { title: string; description: string; tempStorageMs: number }, signal: AbortSignal): Promise<{ sigexDocumentId: string }>;
    uploadData(input: { sigexDocumentId: string; pdf: Uint8Array }, signal: AbortSignal): Promise<{ sha256: string }>;
    startEgovQr(input: { sigexDocumentId: string; description: string }, signal: AbortSignal): Promise<{ operationId: string; expiresAt: Date; qrPng: string; mobileLink: string }>;
    operation(input: { sigexDocumentId: string; operationId: string }, signal: AbortSignal): Promise<SigexOperation>;
    signatures(input: { sigexDocumentId: string }, signal: AbortSignal): Promise<SigexSignatureItem[]>;
    cms(input: { sigexDocumentId: string; signId: number }, signal: AbortSignal): Promise<string>;
  }
  export function createSigexClient(transport: SigexTransport): SigexClient;
  export function httpsTransport(opts: { baseUrl: string; cert: Buffer; key: Buffer }): SigexTransport;
  // sigex-dn.ts
  export function subjectName(structure: { oid: string; value: string }[][]): string;
  export function iinOf(userId: string): string | undefined;
  ```

- [ ] **Step 1: Тесты клиента (поддельный транспорт, форматы §3.2)**

`sigex-client.test.ts` — по одному тесту:
- `register sends private settings and temp storage` — тело `POST /api`: `{ title, description, signType: "cms", settings: { private: true, tempStorageAfterRegistration: tempStorageMs } }`, без `signature`, без `signaturesLimit`/`unique`; ответ `{documentId:"AbC123"}` → `{ sigexDocumentId: "AbC123" }`.
- `uploadData posts octet-stream and returns hex sha256` — `POST /api/AbC123/data`, `bytes` = PDF; ответ `{digests:{"2.16.840.1.101.3.4.2.1": <base64 32 байт>}}` → hex той же строки.
- `uploadData without sha256 digest is rejected` → `SigexError` kind `"rejected"`.
- `startEgovQr maps fields` — `POST /api/AbC123/egovQr` с `{description, language:"ru"}`; `expireAt` мс → `Date`; `qrCode` → `qrPng`; `eGovMobileLaunchLink` → `mobileLink`.
- `operation maps every status` — `new|meta|data` → pending; `done` + `signId: 7` → signed 7; `canceled|canceledFromEgov` → failed canceled; `fail` с `errors.sigex: "eGov signing operation expired"` → expired; `fail` иначе → error; `"weird"` → failed error.
- `message in 200 is an error` — `{message:"Access denied",requestID:1}` → `SigexError("rejected","Access denied","1")`.
- `non-json body is unavailable` — `status 502`, `body "<html>"` → kind `"unavailable"`.
- `abort is timeout` — транспорт отклоняет с `AbortError` → kind `"timeout"`.
- `signatures follows lastSignId up to 5 pages` — первая страница `[ {signId:1} ]`, вторая `[ {signId:2} ]`, третья `[]` → оба элемента; путь второй — `/api/AbC123?lastSignId=1`.
- `cms requests signFormat 0` — путь `/api/AbC123/signature/7?signFormat=0`, ответ `{signature:"MII…"}` → `"MII…"`.

`sigex-dn.test.ts`:
- `subjectName prefers CN and drops iin` — RDN `2.5.4.3`="ИВАНОВ ИВАН", `2.5.4.5`="IIN900101300123" → `"ИВАНОВ ИВАН"`; `expect(result).not.toMatch(/\d{12}/)`.
- `subjectName falls back to G and SN` — без CN: `2.5.4.42`="ИВАН ИВАНОВИЧ", `2.5.4.4`="ИВАНОВ" → `"ИВАНОВ ИВАН ИВАНОВИЧ"`.
- `subjectName never returns digits run` — CN, содержащий 12 цифр, → цифры вырезаны.
- `iinOf` — `"IIN900101300123"` → `"900101300123"`; `"900101300123"`, `"IIN12"`, `""` → `undefined`.

- `get retries once` — `GET` (operation, signatures, cms) при `unavailable` повторяется один раз, если `signal` не истёк; `POST` (register, uploadData, startEgovQr) не повторяется (транспорт вызван 1 раз).

- [ ] **Step 2: Запустить — падают** (`npx vitest run src/modules/documents/providers/sigex-client.test.ts src/modules/documents/providers/sigex-dn.test.ts`; ожидание: модулей нет).
- [ ] **Step 3: Реализовать `createSigexClient`, `httpsTransport`, `subjectName`, `iinOf`**

`httpsTransport`: `https.request` на `new URL(path, baseUrl)`, `cert`, `key`, `minVersion: "TLSv1.3"`, `signal`; JSON —
`Content-Type: application/json`, байты — `application/octet-stream`, оба с `Content-Length`. Клиент: `JSON.parse`
в `try` — ошибка → `unavailable`; поле `message` → `rejected` (в `logger.warn` — `op`, `requestID`, `message`).
- [ ] **Step 4: Запустить — проходят; `npm --prefix apps/web run typecheck`, `lint`.**
- [ ] **Step 5: Commit** — `feat(web): HTTP-клиент SIGEX и разбор DN без ИИН`.

### Task 2: Конфиг SIGEX в env и проверка файлов при старте

**Files:**
- Modify: `apps/web/src/platform/env.ts` (схема около строки 95; `mockChecks`/`appEnvChecks`)
- Create: `apps/web/src/modules/documents/providers/sigex-config.ts`
- Modify: `apps/web/src/modules/documents/index.ts` (экспорт `checkSignatureConfig`), `apps/web/src/instrumentation.ts`
- Test: `apps/web/src/platform/env.test.ts`, `.../providers/sigex-config.test.ts`

**Interfaces:**
- Produces: `env().SIGEX_BASE_URL: string`, `SIGEX_TLS_CERT_FILE?: string`, `SIGEX_TLS_KEY_FILE?: string`,
  `SIGEX_TEMP_STORAGE_DAYS: number`, `SIGEX_MAX_REGISTRATIONS_PER_DEAL: number`;
  `sigexTls(): { cert: Buffer; key: Buffer }` (читает файлы один раз, кэш); `checkSignatureConfig(): void` (при `sigex`
  вызывает `sigexTls()`, ошибка называет переменную; при моке — ничего).

- [ ] **Step 1: Тесты env** — `sigex requires cert and key paths` (нет `SIGEX_TLS_CERT_FILE` → ошибка с этим именем; то
  же для `KEY`); `sigex base url must be https` (`http://sigex.kz:10443` → ошибка `SIGEX_BASE_URL`); `defaults`
  (`SIGEX_BASE_URL` = `https://sigex.kz:10443`, дни 14, предел 4); `ranges` (дни 1 и 61, предел 1 и 21 — отказ);
  `prod with sigex needs processors.signature` (`APP_ENV=prod`, `sigex`, `company.processors.signature === null` →
  ошибка, называющая `company.processors.signature`; если `missingCompanyFields` уже даёт её — тест закрепляет текст).
- [ ] **Step 2: Тесты `sigex-config`** — `missing file names the variable` (путь к несуществующему файлу → ошибка с
  `SIGEX_TLS_KEY_FILE`, без содержимого файла); `empty file is refused`; `reads once` (второй вызов не читает диск).
- [ ] **Step 3: Запустить — падают.**
- [ ] **Step 4: Реализовать** схему zod (только пути, `z.coerce.number().int()` с пределами), проверки, `sigexTls`,
  `checkSignatureConfig`; `register()` в `instrumentation.ts` вызывает `checkSignatureConfig()` после `env()`.
- [ ] **Step 5: Тесты проходят; typecheck, lint. Commit** — `feat(web): конфиг SIGEX — mTLS-файлы, срок хранения, предел регистраций`.

### Task 3: Регистрация документа у SIGEX (`ensureRegistered`)

**Files:**
- Modify: `apps/web/prisma/schema.prisma` (`model Document`, строки около 882–901) + новая миграция
  `prisma/migrations/<время>_document_sigex/migration.sql`
- Create: `apps/web/src/modules/documents/sigex-registration.ts`
- Modify: `apps/web/src/i18n/ru/documents.ts` (`errors.sigexPreparing`, `errors.sigexLimit`, `errors.sigexTooLarge`,
  `sigexTitle(kind, number)`, `sigexDescription(kind, number)`)
- Test: `apps/web/src/modules/documents/sigex-registration.int.test.ts`

**Interfaces:**
- Consumes: `SigexClient`, `SigexError` (Task 1); `env().SIGEX_TEMP_STORAGE_DAYS`, `SIGEX_MAX_REGISTRATIONS_PER_DEAL` (Task 2).
- Produces:
  ```ts
  export async function ensureRegistered(documentId: string, deps: { client: SigexClient; pdf: () => Promise<Uint8Array>; signal: AbortSignal; actor: Actor }): Promise<string>; // sigexDocumentId
  export async function rejectSigexSignature(documentId: string, input: { sigexDocumentId: string; signId: number; reason: string; actor: Actor }): Promise<void>;
  ```
  Поля `Document`: `sigexDocumentId String?`, `sigexRegisteredAt DateTime?`, `sigexClaimAt DateTime?`,
  `sigexRejectedSignIds Int[] @default([])`. Аудит: `document.sigex.registered` (`after: { sigexDocumentId }`),
  `document.sigex.expired`, `document.sigex.mismatch`, `document.sigex.rejected` (`meta: { sigexDocumentId, signId, reason }`).
  `AuditActor` — это `Actor` из `@/modules/audit` (тот же, что даёт `actorOf(user)`).

- [ ] **Step 1: Int-тесты (реальная тестовая БД, поддельный `SigexClient`)**
  - `registers once for two parallel starts` — два `ensureRegistered` параллельно: `register` вызван 1 раз, оба получили один id (второй либо тот же id, либо конфликт `sigexPreparing` — оба допустимы; `register` — ровно 1).
  - `upload failure keeps registration` — `uploadData` падает: `sigexDocumentId` записан, `sigexRegisteredAt` null, `sigexClaimAt` null; повтор — `register` не вызван, `uploadData` вызван снова, затем `sigexRegisteredAt` задан.
  - `sha mismatch refuses and audits` — `uploadData` возвращает другой sha256: ошибка, аудит `document.sigex.mismatch`, `sigexRegisteredAt` null.
  - `expiring storage re-registers once` — `sigexRegisteredAt` = now − 13,5 суток при 14 днях: новый `register`, один аудит `document.sigex.expired` при двух параллельных вызовах.
  - `claim held by other refuses` — `sigexClaimAt` = now − 5 с, `sigexDocumentId` null → конфликт с текстом `ru.documents.errors.sigexPreparing`, `register` не вызван.
  - `stale claim is taken` — `sigexClaimAt` = now − 31 с → регистрирует.
  - `deal limit` — в аудите уже 4 `document.sigex.registered` за этот месяц по документам этой сделки → конфликт `sigexLimit`, `register` не вызван, `logger.warn`.
  - `quota warning at 32` — 31 запись `document.sigex.registered` за месяц в аудите → после 32-й регистрации `logger.warn` с текстом «SIGEX: использовано 32 из 40 регистраций».
  - `refuses oversize pdf before registering` — PDF 5 × 1024 × 1024 + 1 байт → ошибка `sigexTooLarge`, `register` не вызван.
  - `reject adds sign id once` — `rejectSigexSignature` дважды с `signId: 7` → `sigexRejectedSignIds` = `[7]`, аудит `document.sigex.rejected` один раз на каждый вызов, который изменил строку; регистрация не сброшена.
- [ ] **Step 2: Запустить — падают** (`npx vitest run src/modules/documents/sigex-registration.int.test.ts` с `TEST_DATABASE_URL` на `senim_v2web_test`).
- [ ] **Step 3: Миграция и `ensureRegistered` по шагам §3.3 (1–7)** — каждый шаг отдельным коротким `UPDATE`/транзакцией;
  `register` и `uploadData` — вне транзакций; `finally` освобождает захват при ошибке; размер PDF проверяется до
  захвата; `title`/`description` — `ru.documents.sigexTitle/sigexDescription` (вид и номер, без ФИО).
- [ ] **Step 4: Тесты проходят; typecheck, lint. Commit** — `feat(web): регистрация документа у SIGEX — захват, дозагрузка, пределы квоты`.

### Task 4: Контракт провайдера, провайдер sigex и `signing.ts`

**Files:**
- Modify: `apps/web/src/modules/documents/signature.ts` (типы §3.4 целиком)
- Modify: `apps/web/src/modules/documents/providers/mock-signature.ts`, `providers/index.ts`, `providers/sigex.ts`
- Create: `apps/web/src/modules/documents/providers/sigex-session.ts`
- Modify: `apps/web/src/modules/documents/signing.ts` (`startSigning`, `completeSigning`), `views.ts` (`StartedSigning`: `mobileLink`, `ready`)
- Modify: `apps/web/src/app/(app)/deals/[id]/sign/[docId]/actions.ts` (zod `sessionId`, ответ старта — `mobileLink`, `ready`)
- Modify: `apps/web/src/i18n/ru/documents.ts` (тексты §3.7: отменено, срок истёк, сессия устарела, SIGEX недоступен, сертификат недействителен, нет метки времени)
- Test: `providers/providers.test.ts`, `providers/sigex-session.test.ts`, `documents.int.test.ts` (или новый `sigex-signing.int.test.ts`)

**Interfaces:**
- Consumes: Task 1 (`SigexClient`, `subjectName`, `iinOf`, `SigexError`), Task 2 (`sigexTls`, env), Task 3 (`ensureRegistered`, `rejectSigexSignature`).
- Produces: `SignedCert`, `SigningContext`, `SigningSession` (с `qrImage?`, `mobileLink?`, `ready?`), `SigningResult`
  (`failed` — `reason: "canceled" | "expired" | "error"`), `SignatureProvider` с `startSigning(input, ctx)`,
  `getResult(sessionId, ctx)`, `verify({ cms, sha256, cert? })` — ровно как в §3.4;
  `formatSigexSession(p: { doc: string } & ({ op: string } | { sign: number })): string`,
  `parseSigexSession(s: string): ({ doc: string } & ({ op: string } | { sign: number })) | null`;
  `createSigexProvider(client: SigexClient): SignatureProvider`; `signatureProvider()` при `sigex` — провайдер с
  `createSigexClient(httpsTransport({ baseUrl: env().SIGEX_BASE_URL, ...sigexTls() }))` (один экземпляр на процесс).

- [ ] **Step 1: Тесты**
  - `sigex-session.test.ts`: формат и разбор `sx1.AbC123.op.x-Y_1` и `sx1.AbC123.sign.7`; отказ (`null`) для `sx1.a b.op.x`, `sx1.AbC123.sign.x`, длины сверх грамматики, формата мока.
  - `providers.test.ts` (поддельный клиент): `start registers and returns qr` (`qrImage` начинается с `data:image/png;base64,`, `mobileLink`, сессия `op`); `start finds ready signature` (в `signatures` есть `userId: "IIN"+expectedIin` → сессия `sign.*`, `ready: true`, `startEgovQr` не вызван); `ready skips rejected and other iin`; `getResult maps operation states`; `getResult sign session of other iin is stale`; `getResult other document is stale`; `foreign session format is stale` (сессия мока при sigex → `failed`/«сессия устарела»); `verify rejects expired cert`, `verify rejects ocsp not good`, `verify rejects missing tsp`; `verify ok returns name only` (`certSubject` без 12 цифр). Мок — нынешние тесты проходят с новой сигнатурой.
  - int: `no registration when signer iin missing`; `no registration when deal not signable`; `rejected signature is recorded and registration kept` (чужой ИИН → `sigexRejectedSignIds` содержит `signId`, `sigexDocumentId` прежний, `Signature` нет); `cms stored encrypted` (`Signature.signature` начинается с префикса `encryptPii` и не содержит ИИН); `issuer in audit` (`document.signature.added` → `meta.certIssuer`); `double complete writes once`.
- [ ] **Step 2: Запустить — падают.**
- [ ] **Step 3: Реализовать** типы, мок (игнорирует `ctx`; `failed` с `reason: "error"`), сессию, провайдер по §3.4–3.5,
  `signing.ts`: бюджет `AbortSignal.timeout(25_000)` для старта и `15_000` для завершения, остаток — во все вызовы;
  `ctx.ensureRegistered` = `ensureRegistered(doc.id, { client, pdf, signal, actor })`, где `pdf` — экспорт
  `originalPdfBytes(documentId)` из `read.ts` (обёртка над `originalBytes`, проверяет sha256); `expectedIin` — из
  `expectedSigner` (в «Я подписал» — только для `sign.*`); отказ подписи по ИИН/сроку/OCSP/TSP при sigex →
  `rejectSigexSignature`; запись `Signature.signature = encryptPii(cms)` для sigex; `meta.certIssuer` в аудите;
  `SigexError` → тексты `ru` (в ответ действия — без `requestID`). `qrImage` строится из `qrPayload` только если
  провайдер не дал `qrImage`.
- [ ] **Step 4: Тесты проходят; typecheck, lint, `npx vitest run src/modules/documents`. Commit** — `feat(web): подпись через SIGEX — провайдер, сессии, проверки, шифрование CMS`.

### Task 5: Экран подписи — способы от сервера, телефон, готовая подпись

**Files:**
- Modify: `apps/web/src/modules/documents/views.ts` (`SigningDocumentView.signatureProvider: "mock" | "sigex"`). Ruling: спека §3.7 называет поле `ecpMethods`, но список при моке зависит от устройства, которого сервер не знает; поэтому сервер отдаёт провайдера, а список считает `methodsFor(device, provider)` — итог тот же.
- Modify: `apps/web/src/app/(app)/deals/[id]/sign/[docId]/_parts/sign-view.ts` (`methodsFor(device, provider)`), `_parts/SignArea.tsx`
- Modify: `apps/web/src/i18n/ru/app/deal.ts` (листовой модуль, которым пользуется `SignArea`; раздел текстов подписи ЭЦП): «Открыть eGov Mobile», «Если приложение не открылось: скопируйте ссылку или отсканируйте QR с другого устройства», «Скопировать ссылку», «Ссылка скопирована»
- Test: `_parts/sign-view.test.ts`, новый `_parts/SignArea.test.tsx` (образец — `_parts/ActCopyNote.test.tsx`)

**Interfaces:**
- Consumes: `StartedSigning.mobileLink`, `.ready`, `.qrImage` (Task 4).
- Produces: `methodsFor(device: Device, provider: "mock" | "sigex"): readonly SignMethodChoice[]` — `sigex` →
  `["EGOV_QR"]` на обоих устройствах; `mock` — как сейчас.

- [ ] **Step 1: Тесты** — `methodsFor("desktop","sigex")` = `["EGOV_QR"]`, `methodsFor("mobile","sigex")` = `["EGOV_QR"]`,
  мок без изменений; компонент: на телефоне при `mobileLink` главная кнопка — ссылка «Открыть eGov Mobile» с
  `href=mobileLink`, есть «Скопировать ссылку» и маленький QR; на компьютере — QR как раньше; при `ready: true` QR нет,
  сразу «Я подписал»; ошибка действия показывает текст без `requestID`.
- [ ] **Step 2: Падают. Step 3: Реализовать** (`signatureProvider` в представлении — `signatureProvider().name`;
  клиент вызывает `methodsFor(device, provider)`; кнопка ≥ 48 px, `Button` из `@/kit`).
- [ ] **Step 4: Тесты проходят; typecheck, lint; `src/i18n/client-imports.test.ts` зелёный. Commit** — `feat(web): экран подписи SIGEX — eGov Mobile на телефоне, готовая подпись`.

### Task 6: Смоук SIGEX

**Files:**
- Create: `apps/web/scripts/sigex-smoke.ts`
- Modify: `apps/web/package.json` (`"sigex:smoke": "tsx scripts/sigex-smoke.ts"`)

**Interfaces:**
- Consumes: `createSigexClient`, `httpsTransport`, `subjectName`, `iinOf` (Task 1).

- [ ] **Step 1: Реализовать скрипт**: пути сертификата из `SIGEX_TLS_CERT_FILE`/`SIGEX_TLS_KEY_FILE`, срок — 
  `SIGEX_TEMP_STORAGE_DAYS` (умолчание 14); собирает одностраничный PDF «Проверка подписи ARNA» (pdf-lib, шрифт
  `src/modules/documents/fonts/Tinos-Regular.ttf`, `subset: true`); `register` → `uploadData` → **повторный**
  `uploadData` (печатает, принял ли SIGEX повтор) → `startEgovQr` → пишет QR в файл рядом (`sigex-smoke-qr.png`),
  печатает `mobileLink`, `operationId` (для сверки грамматики) → опрос `operation` раз в 3 с до `expiresAt` →
  `signatures` + `cms` → печатает: ИИН — последние 4, `subjectName`, срок сертификата, TSP, OCSP. Ключ не печатается.
  Первая строка вывода: «Тратит 1 регистрацию из квоты SIGEX».
- [ ] **Step 2: typecheck, lint** (скрипт в CI не запускается). **Commit** — `chore(web): смоук SIGEX для ручной проверки`.
  Запуск на живом SIGEX делает основная сессия вместе с владельцем (не исполнитель).

### Task 7: Комплект VPS — общий compose и два режима, режим каталога

**Files:**
- Modify: `deploy/vps/compose.yaml` (убрать стендовое: `STAND_*`, моки, лимиты identity, `APP_ENV`, сервис `stand`)
- Create: `deploy/vps/compose.stand.yaml`, `deploy/vps/compose.prod.yaml` (§4.1–4.2)
- Modify: `deploy/vps/senim` (`compose()`, `need_vars`, `cmd_up`, `cmd_reseed`, `cmd_memo`, `cmd_backup`, `cmd_restore`, проверка режима)
- Modify: `deploy/vps/backup-entrypoint.sh` (строка `mode=<режим>` в `manifest`)
- Test: `tools/standinit/bundle_test.go` (рендер пар), `.github/workflows/v2.yml` (`vps-smoke`: шаг `docker compose config` обеих пар с тестовым `stand.vars`)

**Interfaces:**
- Produces: `senim` читает режим `mode_of_dir()` из `$SENIM_DIR/mode` (`stand`|`prod`); `compose()` использует
  `-f compose.yaml -f compose.<режим>.yaml`; `need_vars` сканирует оба файла.

- [ ] **Step 1: Тесты Go** — `TestProdBundleHasNoStand` (разобрать `compose.yaml` + `compose.prod.yaml` слиянием по
  сервисам: нет ключа с префиксом `STAND_`, нет значения `mock` у `*_PROVIDER`, нет сервиса `stand`, `APP_ENV: prod`
  у `web`, `identity`, `identity-migrate`); `TestStandBundleUnchanged` (пара стенда: `STAND_OPEN: "true"`, моки, сервис
  `stand`, `APP_ENV: staging` — как было до раскладки); прежние `TestSeedCommandOneSource`, `TestMemoryBudget` — по
  паре стенда (бюджет prod — без `stand`, тот же предел 3072 MiB).
- [ ] **Step 2: Shell-тест `senim`** (файл `tools/standinit/senim_test.go`, запускает `sh deploy/vps/senim` с
  `SENIM_DIR` во временном каталоге и поддельным `docker` в `PATH`, который пишет аргументы в файл):
  `mode mismatch refuses` (`mode`=prod, `SENIM_MODE=stand` → код ≠ 0, строка «режим stand.vars не совпадает»);
  `old dir becomes stand` (нет `mode` и `SENIM_MODE`, есть `stand.vars` → после `senim logs` есть `mode`=stand и
  строка `SENIM_MODE=stand`); `install and init skip mode check`; `prod up skips seed` (в аргументах `docker` нет
  `--profile seed`); `prod reseed and memo refuse` («в боевом режиме сида нет»); `restore refuses other mode`
  (`manifest` с `mode=stand` в каталоге prod); `set without mode is stand`.
- [ ] **Step 3: Падают. Step 4: Реализовать** раскладку и `senim`. Шаг CI: после сборки образов —
  `docker compose -f deploy/vps/compose.yaml -f deploy/vps/compose.prod.yaml --env-file <тест> config -q` и то же для
  стенда; тестовый `stand.vars` — из `standinit vars` (Task 8) во временный каталог.
- [ ] **Step 5: `go test ./tools/...`, `go vet`, lint. Commit** — `feat(vps): комплект — общий compose и режимы стенд/prod, режим каталога`.

### Task 8: `init --prod`, секреты SIGEX, `senim admin`, проверки перед запуском

**Files:**
- Modify: `tools/standinit/main.go` (`vars -prod`), `tools/standinit/main_test.go`
- Create: `deploy/vps/stand.vars.prod.example`
- Modify: `deploy/vps/tools-entrypoint.sh` (`init [--prod] <домен>`: файл `mode`, каталог `secrets/sigex`; `protected()` — `secrets`, `mode`)
- Modify: `deploy/vps/senim` (`cmd_init --prod`, `cmd_admin`, права `secrets/sigex` в `cmd_up`, проверки §4.6)
- Modify: `tools/services/services_test.go` (сверка образца prod)
- Test: `tools/standinit/main_test.go`, `tools/standinit/senim_test.go`

**Interfaces:**
- Consumes: режим каталога и `compose()` (Task 7).
- Produces: `standinit vars -prod -domain <d> -out <dir>`; ключи prod без `STAND_*_TOTP_SECRET` и лимитов
  `IDENTITY_OTP_*`/`IDENTITY_EMAIL_*`, с пустыми `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_SENDER`,
  `IDENTITY_OTP_PROVIDER`, `IDENTITY_EMAIL_PROVIDER`, `FEATURE_REVIEWS`, `FEATURE_DEAL_PORTFOLIO` и
  `SENIM_MODE=prod`; `senim admin` (телефон со stdin).

- [ ] **Step 1: Тесты** — `TestProdVarsOmitStandSecrets`; `TestProdVarsEmptyOwnerKeys` (пустые ровно семь ключей выше);
  `TestVarsMatchExample` для каждого режима со своим образцом; `TestVarsRandom` и `TestVarsPassStrictLoaders` — и для
  prod (строгий загрузчик identity с `APP_ENV=prod` падает только на пустых провайдерах); senim: `prod up names empty
  owner keys` («в stand.vars пусто: SMS_HTTP_URL»); `prod up needs sigex files` (нет или пусты
  `secrets/sigex/client-cert.crt`, `client-key.pem`); `up sets sigex perms` (поддельный `chown`/`chmod` в `PATH`:
  `root:1000`, каталог 0750, файлы 0640); `admin reads phone from stdin` (аргументы `docker` содержат
  `grant-admin --phone +77001234567`, номер не в аргументах `senim`); `init prod writes mode prod`.
- [ ] **Step 2: Падают. Step 3: Реализовать.** Проверить по коду identity/web (ADR-018), что администратор, созданный
  `grant-admin` без имени, при входе получает экран «Как к вам обращаться?», а не отказ; если отказ — записать
  находку в отчёт задачи, код входа в этой задаче не менять.
- [ ] **Step 4: `go test ./tools/...`, `go vet`, lint. Commit** — `feat(vps): senim init --prod, секреты SIGEX, senim admin, проверки перед запуском`.

### Task 9: Метка режима в базе web и отказ сида

**Files:**
- Modify: `apps/web/prisma/schema.prisma` (`model DeploymentMode { id Int @id @default(1); mode String; createdAt DateTime @default(now()) }`) + миграция
- Create: `apps/web/src/platform/deployment-mode.ts`
- Modify: `apps/web/src/instrumentation.ts`, `apps/web/prisma/seed.ts` (и `src/seed/plan.ts`, если план решает там)
- Test: `apps/web/src/platform/deployment-mode.int.test.ts`, тест сида (`src/seed/plan.test.ts` или int)

**Interfaces:**
- Produces: `assertDeploymentMode(appEnv: "dev" | "staging" | "prod"): Promise<void>` — пустая таблица: пишет `prod`
  при `prod`, иначе `stand`; `prod` при не-`prod` — ошибка «база боевого режима: запуск в режиме стенда запрещён»;
  `stand` при `prod` — «база стенда: в prod нужна пустая база».

- [ ] **Step 1: Int-тесты** — `empty table records mode`; `prod base refuses staging`; `stand base refuses prod`;
  `concurrent first start writes one row` (два вызова параллельно — одна строка, оба без ошибки); сид:
  `seed refuses prod marked base` (строка `prod` → сид не пишет данные и выходит с ошибкой).
- [ ] **Step 2: Падают. Step 3: Реализовать** (`INSERT … ON CONFLICT DO NOTHING`, затем чтение); `register()` вызывает
  после `checkSignatureConfig()`; в `dev` без `NODE_ENV=production` проверка тоже работает (машина разработчика —
  `stand`).
- [ ] **Step 4: Тесты; typecheck, lint. Commit** — `feat(web): метка режима в базе — стенд не стартует на боевой базе`.

### Task 10: `MaxAge` потока JetStream

**Files:**
- Modify: `pkg/outbox/outbox.go` (`EnsureStream(ctx, js, source, maxAge time.Duration)`), вызов в `services/identity/internal/run.go:258`
- Modify: `services/identity/internal/config.go` (`IDENTITY_STREAM_MAX_AGE`), `pkg/inbox/inbox.go` (комментарий о порядке сроков — сверить умолчание хранения inbox ≥ 30 суток + задержка релея)
- Modify: `deploy/compose/dev.vars`, `deploy/vps/stand.vars.example` только если сверка `tools/services` требует ключ (умолчание сервиса — без ключа)
- Test: `pkg/outbox/outbox_test.go`, `services/identity/internal/config_test.go`

**Interfaces:**
- Produces: `outbox.EnsureStream(ctx, js, source string, maxAge time.Duration) (jetstream.Stream, error)`;
  `maxAge <= 0` — ошибка; `Config.StreamMaxAge time.Duration` (умолчание 720h, меньше 168h — ошибка конфига).

- [ ] **Step 1: Тесты** — `TestEnsureStreamSetsMaxAge` (поток создан с `MaxAge` = переданному; Docker — в CI);
  `TestEnsureStreamRejectsZeroMaxAge` (без Docker); конфиг: умолчание 720h, `100h` → ошибка с именем переменной,
  `200h` принято.
- [ ] **Step 2: Падают. Step 3: Реализовать.** Если умолчание срока хранения inbox меньше 30 суток + задержка релея —
  поднять его и записать в отчёт.
- [ ] **Step 4: `go vet ./...`, lint, `go test ./pkg/outbox/... ./services/identity/...` (без Docker часть пропускается).
  Commit** — `feat(go): MaxAge потока outbox — поток identity не растёт без предела`.

### Task 11: Документы — переход в боевой режим и список готовности

**Files:**
- Modify: `docs/deploy/vps.md` (новый раздел «Переход в боевой режим» по §4.8; шпаргалка — `senim init --prod`, `senim admin`; раздел 8 и приложение — режимы)
- Modify: `docs/prod-readiness.md` (SIGEX — сделано, остаётся `company.processors.signature` и редакция документов; `encryptPii` без `kid`; тариф SIGEX Lite при > 20 сделок; отставание консьюмера при простое > MaxAge; боевой режим VPS — сделано, остались SMS, почта, реквизиты, хостинг в РК)
- Modify: `deploy/vps/compose*.yaml` — шапки-комментарии под новую раскладку (если Task 7 их не обновила)

- [ ] **Step 1: Написать разделы**; команды и имена — ровно как в `senim` после Task 7–8.
- [ ] **Step 2: Проверить ссылки** (`grep -n "compose.yaml" docs/deploy/vps.md` — упоминания согласованы с тремя файлами).
- [ ] **Step 3: Commit** — `docs: переход стенда в боевой режим и обновлённый список готовности к prod`.

---

После Task 11 — полный `npm --prefix apps/web run check` (строка запуска из памяти о букве диска), Go-проверки
DoD, итоговое ревью ветки; смоук SIGEX (Task 6) — с владельцем.
