# Запуск в prod: SIGEX и боевой режим стенда — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Редакция 2 — после ревью плана 7/10.

**Goal:** подпись оферты и акта через SIGEX (eGov Mobile) в web и боевой режим `senim init --prod` для VPS.

**Architecture:** web регистрирует документ у SIGEX без подписи (mTLS), запускает подпись коротким `egovQr`, читает
статус коротким `GET`. Провайдер не хранит состояния, регистрация лежит в `Document`. VPS-комплект раскладывается на
общий compose и два режима. Режим закреплён в каталоге, в манифесте копии и в базе web.

**Tech Stack:** Next.js 16, Prisma 7, vitest, `node:https`; Go 1.27.5 (`tools/standinit`, `pkg/outbox`, `identity`);
POSIX sh (`deploy/vps/senim`), docker compose.

**Spec:** `docs/superpowers/specs/2026-12-17-prod-launch-design.md` (редакция 3). Разделы спеки обозначены «§N». К
брифу каждой задачи прикладываются нужные разделы спеки, потому что задачи опираются на них дословно.

## Global Constraints

- CLAUDE.md корня и `apps/web/CLAUDE.md` обязательны:
  - тексты интерфейса — только из `ru`; клиентский код импортирует листовые модули `@/i18n/ru/<зона>`;
  - без `any` и без `console.log`, только `logger`;
  - вход сервера — сначала zod, затем `requireUser`;
  - изменения документа — в `transaction()` с `recordAudit()` в той же транзакции;
  - конкурентное изменение — условный `UPDATE` с проверкой числа строк.
- Внешние вызовы SIGEX — никогда внутри транзакции и не под блокировкой строки (§3.3).
- Ответ SIGEX с полем `message` — ошибка при любом HTTP-коде (§2). В журнал пишутся только `requestID`, `message` и
  имя операции; тела ответов не логируются.
- mTLS: `minVersion: "TLSv1.3"`; проверка сертификата сервера включена (`rejectUnauthorized` не трогать).
- ИИН:
  - в `Signature.certSubject` — только ФИО;
  - CMS от sigex хранится через `encryptPii`;
  - в интерфейсе и отчётах — последние 4 символа.
- Значения:
  - `SIGEX_BASE_URL` по умолчанию `https://sigex.kz:10443`;
  - `SIGEX_TEMP_STORAGE_DAYS` — от 2 до 60, по умолчанию 14;
  - `SIGEX_MAX_REGISTRATIONS_PER_DEAL` — от 2 до 20, по умолчанию 4;
  - захват регистрации — 30 с;
  - предупреждение о квоте — когда регистраций за календарный месяц (по `Asia/Almaty`) стало 32 или больше;
  - предел PDF — 5 × 1024 × 1024 байт;
  - бюджет вызовов SIGEX: в «Начать» — 25 с, в «Я подписал» — 15 с. У вызовов identity остаётся свой дедлайн web
    (5 с), сигнатуры identity не меняются;
  - `IDENTITY_STREAM_MAX_AGE` по умолчанию 720h, меньше 168h — ошибка.
- Грамматика сессии sigex: `^sx1\.([A-Za-z0-9]{1,64})\.(op\.[A-Za-z0-9_-]{1,128}|sign\.\d{1,18})$`. Символы
  `operationId` сверяет смоук (Task 3).
- OID sha256 в `digests` — `2.16.840.1.101.3.4.2.1`; `userId` SIGEX — `IIN` и 12 цифр.
- Слов «комиссия» и «эскроу» в интерфейсе покупателя и мастера нет (сторож уже есть).
- Сертификаты и ключи в репозиторий не коммитятся. Клиент SIGEX тестируется с поддельным транспортом.
- Тестовые базы — только `senim_v2web_test` и `senim_v2web_e2e` на 5442. Порты 3000, 3100, 3110, 5440, 5442 не
  занимать. `npm run db:up` не запускать.
- Проверки:
  - web — `npm --prefix apps/web run typecheck`, `lint` и точечные `npx vitest run <файл>` из `apps/web` (строка
    запуска — из памяти проекта о букве диска);
  - Go — `go vet ./...`, `go tool golangci-lint run ./...`, `go test ./<пакет>/...`. Тесты с Docker локально не идут,
    их гоняет CI.
- Обновление нынешнего стенда PayLink (`senim install` и `senim up`) не меняет ни у одного контейнера окружение, тома,
  лимиты памяти и зависимости (эталонный рендер, Task 8).
- Коммиты — Conventional Commits по-русски, тело «почему / что / как проверено», трейлер
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; LF, UTF-8.

## Rulings (отступления от спеки)

- R1. Порт `SigexClient` живёт в `providers/sigex-client.ts`, а не в `sigex.ts` (§3.4): клиент и транспорт отделены от
  логики провайдера. Прежний интерфейс в `sigex.ts` удаляется.
- R2. В ветку `SigningResult.signed` добавлено `signId?: number`, в `SigningContext` — `rejectedSignIds: readonly number[]`,
  в `SignedCert` — `hasTimestamp: boolean`. §3.4 их не называет, но без них §3.5 не реализуется. Когда метки времени
  нет, `signedAt` берётся из `storedAt`; такая подпись всё равно отвергается.
- R3. Способы ЭЦП считает `page.tsx` (`methodsFor(device, env().SIGNATURE_PROVIDER)`) и передаёт в `SignArea`
  свойством `ecpMethods`. `SigningDocumentView` не меняется. §3.7 называет это поле частью представления; итог тот же,
  а списку документов не приходится делать лишнюю работу.
- R4. Сброс регистрации — при истекающем хранении и когда SIGEX не принял повторный `/data` — очищает и
  `sigexRejectedSignIds`: эти `signId` относятся к старой регистрации.
- R5. Пересев (`truncateAll`, `retime`) не очищает `DeploymentMode`. Пустая таблица при `APP_ENV=prod` и непустой базе —
  отказ, а не запись `prod`: старый стенд без метки не становится боевым.
- R6. Клиент SIGEX — один на процесс, его отдаёт `sigexClient()` из `providers/index.ts`. Им пользуются и провайдер, и
  `ensureRegistered`. Для тестов есть `setSigexClientForTests`.

## Review Focus

1. Акт с фото сдачи больше 5 МБ (предел QR на бесплатном тарифе SIGEX). Ожидается понятный отказ до регистрации, квота
   не тратится. Task 4, тест `refuses oversize pdf before registering`.
2. SIGEX или прокси отвечает не JSON (HTML 502, пустое тело). Ожидается «SIGEX недоступен», а не падение разбора.
   Task 1, тест `non-json body is unavailable`.
3. У подписанта нет ИИН в identity. Ожидается отказ «нет ИИН» до регистрации. Task 5, тест
   `no registration when signer iin missing`.
4. Сделка уже не на шаге подписи. «Начать» отказывает до регистрации. Task 5, тест
   `no registration when deal not signable`.
5. «Я подписал» по сессии мока после переключения провайдера на sigex. Ожидается «сессия устарела», без записи.
   Task 5, тест `foreign session format is stale`.

---

### Task 1: HTTP-клиент SIGEX и разбор DN

**Files:**
- Create: `apps/web/src/modules/documents/providers/sigex-client.ts`, `.../providers/sigex-dn.ts`
- Test: `.../providers/sigex-client.test.ts`, `.../providers/sigex-dn.test.ts`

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

- [ ] **Step 1: Тесты клиента** (`sigex-client.test.ts`, поддельный транспорт, форматы §3.2):
  - `register sends private settings and temp storage`:
    - тело `POST /api` — `{ title, description, signType: "cms", settings: { private: true, tempStorageAfterRegistration: tempStorageMs } }`;
    - в теле нет `signature`, `signaturesLimit`, `unique`;
    - ответ `{documentId:"AbC123"}` даёт `{ sigexDocumentId: "AbC123" }`.
  - `uploadData posts octet-stream and returns hex sha256`: `POST /api/AbC123/data`, `bytes` — это PDF;
    `digests["2.16.840.1.101.3.4.2.1"]` (base64 от 32 байт) превращается в hex.
  - `uploadData without sha256 digest is rejected` — `SigexError` с kind `"rejected"`.
  - `startEgovQr maps fields`: `POST /api/AbC123/egovQr` с `{description, language:"ru"}`; `expireAt` (мс) → `Date`;
    `qrCode` → `qrPng`; `eGovMobileLaunchLink` → `mobileLink`.
  - `operation maps every status`:
    - `new`, `meta`, `data` → pending;
    - `done` с `signId: 7` → signed 7;
    - `canceled`, `canceledFromEgov` → canceled;
    - `fail` с `errors.sigex: "eGov signing operation expired"` → expired;
    - любой другой `fail` → error;
    - `"weird"` → error.
  - `message in 200 is an error`: `{message:"Access denied",requestID:1}` → `SigexError("rejected","Access denied","1")`.
  - `non-json body is unavailable`: `status 502` с телом `"<html>"` → `"unavailable"`; пустое тело — тоже.
  - `abort is timeout`: транспорт отклоняет с `AbortError` → `"timeout"`.
  - `signatures follows lastSignId`: страницы `[{signId:1}]`, `[{signId:2}]`, `[]` дают оба элемента; путь второго
    запроса — `/api/AbC123?lastSignId=1`.
  - `signatures stops after 5 pages`: если каждая страница непуста, транспорт вызван ровно 5 раз.
  - `cms requests signFormat 0`: путь `/api/AbC123/signature/7?signFormat=0`, ответ `{signature:"MII…"}` → `"MII…"`.
  - `get retries once`: `GET` при `unavailable` повторяется один раз, если `signal` не истёк; `POST` не повторяется
    (транспорт вызван 1 раз).
- [ ] **Step 2: Тесты DN** (`sigex-dn.test.ts`):
  - `subjectName prefers CN and drops iin`: CN `2.5.4.3`="ИВАНОВ ИВАН" и `2.5.4.5`="IIN900101300123" дают
    `"ИВАНОВ ИВАН"`; результат `not.toMatch(/\d{12}/)`.
  - `subjectName falls back to G and SN`: `2.5.4.42`="ИВАН ИВАНОВИЧ" и `2.5.4.4`="ИВАНОВ" дают
    `"ИВАНОВ ИВАН ИВАНОВИЧ"`.
  - `subjectName never returns digits run`: из CN с 12 цифрами цифры вырезаны.
  - `iinOf`: `"IIN900101300123"` → `"900101300123"`; `"900101300123"`, `"IIN12"` и `""` → `undefined`.
- [ ] **Step 3: Запустить — тесты падают.**
- [ ] **Step 4: Реализовать.**
  - `httpsTransport`: `https.request` на `new URL(path, baseUrl)` с `cert`, `key`, `minVersion: "TLSv1.3"` и `signal`.
    JSON уходит как `application/json`, байты — как `application/octet-stream`, оба с `Content-Length`.
  - Клиент: `JSON.parse` в `try` (ошибка разбора → `unavailable`); поле `message` → `rejected` и
    `logger.warn({ op, requestID, message })`.
- [ ] **Step 5: Тесты проходят; typecheck, lint. Commit** — `feat(web): HTTP-клиент SIGEX и разбор DN без ИИН`.

### Task 2: Конфиг SIGEX и проверка файлов при старте

**Files:**
- Modify: `apps/web/src/platform/env.ts` (схема около строки 95, `mockChecks`/`appEnvChecks`)
- Create: `apps/web/src/modules/documents/providers/sigex-config.ts`
- Modify: `apps/web/src/modules/documents/index.ts` (экспорт `checkSignatureConfig`), `apps/web/src/instrumentation.ts`
- Test: `apps/web/src/platform/env.test.ts`, `.../providers/sigex-config.test.ts`

**Interfaces:**
- Produces:
  - `env()`: `SIGEX_BASE_URL: string`, `SIGEX_TLS_CERT_FILE?: string`, `SIGEX_TLS_KEY_FILE?: string`,
    `SIGEX_TEMP_STORAGE_DAYS: number`, `SIGEX_MAX_REGISTRATIONS_PER_DEAL: number`;
  - `sigexTls(): { cert: Buffer; key: Buffer }` — читает файлы один раз и кэширует;
  - `checkSignatureConfig(): void` — при `sigex` вызывает `sigexTls()`, ошибка называет переменную; при моке ничего не
    делает.

- [ ] **Step 1: Тесты env:**
  - `sigex requires cert and key paths`: без `SIGEX_TLS_CERT_FILE` — ошибка с этим именем; то же для `KEY`;
  - `sigex base url must be https`: `http://sigex.kz:10443` — ошибка `SIGEX_BASE_URL`;
  - `defaults`: `https://sigex.kz:10443`, 14, 4;
  - `ranges`: дни 1 и 61, предел 1 и 21 — отказ;
  - `prod with sigex needs processors.signature`: `APP_ENV=prod`, `sigex` и `company.processors.signature === null` —
    отказ. `missingCompanyFields` уже его даёт, тест это закрепляет.
- [ ] **Step 2: Тесты `sigex-config`:**
  - `missing file names the variable`: ошибка содержит `SIGEX_TLS_KEY_FILE` и не содержит байтов файла;
  - `empty file is refused`;
  - `reads once`.
- [ ] **Step 3: Запустить — тесты падают.**
- [ ] **Step 4: Реализовать.** В zod — только пути; числа — `z.coerce.number().int()` с пределами. `register()` в
  `instrumentation.ts` вызывает `checkSignatureConfig()` после `env()`.
- [ ] **Step 5: Тесты; typecheck, lint. Commit** — `feat(web): конфиг SIGEX — mTLS-файлы, срок хранения, предел регистраций`.

### Task 3: Смоук SIGEX

**Files:**
- Create: `apps/web/scripts/sigex-smoke.ts`
- Modify: `apps/web/package.json` (`"sigex:smoke": "tsx scripts/sigex-smoke.ts"`)

**Interfaces:**
- Consumes: Task 1 (`createSigexClient`, `httpsTransport`, `subjectName`, `iinOf`).

- [ ] **Step 1: Реализовать скрипт.**
  - Пути сертификата — из `SIGEX_TLS_CERT_FILE` и `SIGEX_TLS_KEY_FILE`; срок — `SIGEX_TEMP_STORAGE_DAYS`, по умолчанию 14.
  - Первая строка вывода: «Тратит 1 регистрацию из квоты SIGEX».
  - Собирает одностраничный PDF «Проверка подписи ARNA»: pdf-lib, шрифт
    `src/modules/documents/fonts/Tinos-Regular.ttf`, `subset: true`.
  - Шаги:
    1. `register`;
    2. `uploadData`;
    3. повторный `uploadData` — печатает, принят ли повтор и совпал ли sha256;
    4. `startEgovQr` — QR в файл `sigex-smoke-qr.png` в текущем каталоге, печатает `mobileLink` и `operationId`;
    5. опрос `operation` раз в 3 с до `expiresAt`;
    6. `signatures` и `cms`.
  - В конце печатает: ИИН (последние 4 символа), `subjectName`, срок сертификата, TSP, OCSP. Ключ не печатается.
- [ ] **Step 2: typecheck, lint. Commit** — `chore(web): смоук SIGEX для ручной проверки`.
- [ ] **Step 3: Запуск на живом SIGEX.** Его делает основная сессия вместе с владельцем, не исполнитель. Итог
  записывается в журнал SDD: принят ли повторный `/data`, принят ли срок 14 дней, как выглядит `operationId`. От итога
  зависят дальнейшие задачи:
  - повтор `/data` не принят — шаг 3 в Task 4 идёт веткой «сброс и новая регистрация»;
  - срок не принят — умолчание в Task 2 уменьшается;
  - `operationId` не подходит под грамматику — она правится в Global Constraints до Task 5.

### Task 4: Регистрация документа у SIGEX (`ensureRegistered`)

**Files:**
- Modify: `apps/web/prisma/schema.prisma` (`model Document`, строки около 882–901) и миграция `prisma/migrations/<время>_document_sigex/migration.sql`
- Create: `apps/web/src/modules/documents/sigex-registration.ts`
- Modify: `apps/web/src/i18n/ru/documents.ts` (`errors.sigexPreparing`, `errors.sigexLimit`, `errors.sigexTooLarge`, `sigexTitle(kind, number)`, `sigexDescription(kind, number)`)
- Test: `apps/web/src/modules/documents/sigex-registration.int.test.ts`

**Interfaces:**
- Consumes: Task 1 (`SigexClient`, `SigexError`), Task 2 (env).
- Produces:
  ```ts
  export async function ensureRegistered(documentId: string, deps: { client: SigexClient; pdf: () => Promise<Uint8Array>; signal: AbortSignal; actor: Actor }): Promise<{ sigexDocumentId: string; rejectedSignIds: number[] }>;
  export async function rejectSigexSignature(documentId: string, input: { sigexDocumentId: string; signId: number; reason: string; actor: Actor }): Promise<void>;
  ```
  - `Actor` — из `@/modules/audit`.
  - Поля `Document`: `sigexDocumentId String?`, `sigexRegisteredAt DateTime?`, `sigexClaimAt DateTime?`,
    `sigexRejectedSignIds Int[] @default([])`.
  - События аудита:
    - `document.sigex.registered` (`after: { sigexDocumentId }`);
    - `document.sigex.expired`;
    - `document.sigex.mismatch`;
    - `document.sigex.reset` — повтор `/data` не принят;
    - `document.sigex.rejected` (`meta: { sigexDocumentId, signId, reason }`).

- [ ] **Step 1: Int-тесты** (тестовая БД, поддельный `SigexClient`):
  - `registers once for two parallel starts`: `register` вызван ровно 1 раз; второй вызов получает тот же id или
    конфликт `sigexPreparing`.
  - `upload failure keeps registration`: `uploadData` падает — `sigexDocumentId` записан, `sigexRegisteredAt` и
    `sigexClaimAt` равны null. Повтор идёт без `register`, снова вызывает `uploadData`, после чего `sigexRegisteredAt`
    задан.
  - `rejected re-upload resets and re-registers`: повторный `uploadData` отвечает `SigexError("rejected")` — поля
    сбрасываются (и `sigexRejectedSignIds` тоже), пишется аудит `document.sigex.reset`, документ регистрируется заново.
    Ветка нужна, если смоук (Task 3) покажет, что повтор не принимается; тест пишется в любом случае. Условие ветки
    после смоука сужается до текста `message`, который SIGEX вернёт на повтор (до того — TODO со ссылкой на итог
    смоука): «Access denied» и квота регистрацию не сбрасывают.
  - `parallel re-upload after failure uploads once`: после сбоя загрузки два параллельных вызова — `uploadData` вызван
    1 раз, второй получает `sigexPreparing`, сброса нет.
  - `register failure releases claim`: `register` падает — `sigexClaimAt` равен null, повтор сразу регистрирует.
  - `sha mismatch refuses and audits`: ошибка, аудит `document.sigex.mismatch`, `sigexRegisteredAt` равен null.
  - `expiring storage re-registers once`: при `sigexRegisteredAt` = now − 13,5 суток и сроке 14 дней — новая
    регистрация, `sigexRejectedSignIds` пуст; при двух параллельных вызовах — ровно один аудит `document.sigex.expired`.
  - `claim held by other refuses`: при `sigexClaimAt` = now − 5 с и без id — конфликт `sigexPreparing`, `register` не
    вызван.
  - `stale claim is taken`: при `sigexClaimAt` = now − 31 с — регистрирует.
  - `deal limit`: при 4 аудитах `document.sigex.registered` за этот месяц по документам сделки — конфликт `sigexLimit`,
    `register` не вызван, `logger.warn` с id сделки, захват не взят.
  - `quota warning from 32`: при 31 записи за месяц (по Алматы) после регистрации — `logger.warn` «SIGEX: использовано
    32 из 40 регистраций»; на 33-й — снова.
  - `refuses oversize pdf before registering`: PDF размером 5 × 1024 × 1024 + 1 байт — `sigexTooLarge`, `register` не
    вызван.
  - `reject adds sign id once`: два вызова `rejectSigexSignature` с `signId: 7` — `sigexRejectedSignIds` равен `[7]`,
    ровно один аудит `document.sigex.rejected`, регистрация не сброшена.
- [ ] **Step 2: Запустить — тесты падают** (`TEST_DATABASE_URL` на `senim_v2web_test`).
- [ ] **Step 3: Реализовать по §3.3, шаги 1–7.** Порядок:
  1. проверка размера PDF — до всего остального;
  2. есть регистрация в сроке и с загруженными данными — вернуть её;
  3. хранение истекает — условный сброс (R4);
  4. перед новым `register` — предел сделки (отказ по пределу не берёт захват);
  5. захват (§3.3, шаг 2: `sigexRegisteredAt IS NULL` и захват свободен или старше 30 с) — перед **любой** загрузкой:
     и перед дозагрузкой (id записан, `sigexRegisteredAt` пуст), и перед новым `register`;
  6. id нет — `register` и сразу запись id;
  7. `uploadData`, сверка sha256, запись `sigexRegisteredAt`.

  Каждый шаг — короткий `UPDATE` или отдельная транзакция. `register` и `uploadData` вызываются вне транзакций;
  `finally` освобождает захват при ошибке. `title` и `description` — из `ru.documents.sigexTitle` и
  `ru.documents.sigexDescription`.
- [ ] **Step 4: Тесты; typecheck, lint. Commit** — `feat(web): регистрация документа у SIGEX — захват, дозагрузка, пределы квоты`.

### Task 5: Контракт провайдера, провайдер sigex, `signing.ts`, тексты отказов

**Files:**
- Modify: `apps/web/src/modules/documents/signature.ts` (типы §3.4 и R2)
- Modify: `providers/mock-signature.ts`, `providers/index.ts` (`sigexClient()`, `setSigexClientForTests`, R6), `providers/sigex.ts` (прежний `SigexClient` удалить, R1)
- Create: `providers/sigex-session.ts`; `apps/web/src/modules/documents/original-pdf.ts` (`originalPdfBytes` в отдельном файле, чтобы не было цикла `signing.ts` ↔ `read.ts`)
- Modify: `signing.ts` (`startSigning`, `completeSigning`), `views.ts` (`StartedSigning`: `mobileLink?`, `ready?`)
- Modify: `apps/web/src/app/(app)/deals/[id]/sign/[docId]/actions.ts` — zod `sessionId`; ответ старта несёт `mobileLink` и `ready`; в `retext` → `byMessage` добавить строку для каждого нового текста `ru.documents.errors`
- Modify: `apps/web/src/i18n/ru/documents.ts` (`errors`, §3.7):
  - отменено;
  - срок истёк;
  - сессия устарела;
  - `sigexUnavailable` — «SIGEX недоступен — попробуйте позже» вместо нынешнего «ещё не подключена»;
  - `sigexRejected` — SIGEX отклонил запрос;
  - сертификат недействителен или отозван;
  - нет метки времени.
- Modify: `apps/web/src/i18n/ru/app/deal.ts` (`sign.errors` — тексты экрана для всех строк выше, а также для `sigexPreparing`, `sigexLimit`, `sigexTooLarge`)
- Test: `providers/providers.test.ts` (тесты SIGEX переписать), `providers/sigex-session.test.ts`, новый `sigex-signing.int.test.ts`, `actions.int.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 2 (`sigexTls`), Task 4 (`ensureRegistered`, `rejectSigexSignature`).
- Produces (§3.4 и R2):
  ```ts
  export type SignedCert = { subjectName: string; serial: string; iin?: string; issuer: string; validFrom: Date; validUntil: Date; signedAt: Date; ocspGood: boolean; hasTimestamp: boolean };
  export type SigningContext = { ensureRegistered(): Promise<{ sigexDocumentId: string; rejectedSignIds: readonly number[] }>; sigexDocumentId: string | null; rejectedSignIds: readonly number[]; expectedIin?: string };
  export type SigningSession = { sessionId: string; method: SignMethod; qrPayload?: string; qrImage?: string; mobileLink?: string; expiresAt: Date; ready?: boolean };
  export type SigningResult = { status: "pending" } | { status: "signed"; cms: string; method: SignMethod; cert?: SignedCert; signId?: number } | { status: "failed"; reason: "canceled" | "expired" | "error" };
  export interface SignatureProvider { readonly name: "mock" | "sigex"; startSigning(input: { documentId: string; description: string; sha256: string; method: SignMethod; signer: Signer }, ctx: SigningContext): Promise<SigningSession>; getResult(sessionId: string, ctx: SigningContext): Promise<SigningResult>; verify(input: { cms: string; sha256: string; cert?: SignedCert }): Promise<VerifiedSignature> }
  export function formatSigexSession(p: { doc: string } & ({ op: string } | { sign: number })): string;
  export function parseSigexSession(s: string): ({ doc: string } & ({ op: string } | { sign: number })) | null;
  export function createSigexProvider(client: SigexClient): SignatureProvider;
  export function sigexClient(): SigexClient; // providers/index.ts, один на процесс
  export function setSigexClientForTests(c: SigexClient | null): void; // только при NODE_ENV=test, иначе бросает
  export function originalPdfBytes(documentId: string): Promise<Uint8Array>; // сверяет sha256, как originalBytes в read.ts
  ```
  - `sigexClient()` по умолчанию возвращает `createSigexClient(httpsTransport({ baseUrl: env().SIGEX_BASE_URL, ...sigexTls() }))`.
  - `signatureProvider()` при `sigex` возвращает `createSigexProvider(sigexClient())`.

- [ ] **Step 1: Тесты.**
  - `sigex-session.test.ts`:
    - формат и разбор `sx1.AbC123.op.x-Y_1` и `sx1.AbC123.sign.7`;
    - `null` для `sx1.a b.op.x`, `sx1.AbC123.sign.x`, для длин сверх грамматики и для формата мока.
  - `providers.test.ts` (поддельный клиент):
    - `start registers and returns qr` — `qrImage` начинается с `data:image/png;base64,`, есть `mobileLink`, сессия
      вида `op`;
    - `start finds ready signature` — в `signatures` есть `userId: "IIN"+expectedIin`: сессия `sign.*`, `ready: true`,
      `startEgovQr` не вызван;
    - `ready skips rejected and other iin` — `signId` из `rejectedSignIds` и подпись с чужим ИИН не берутся, выдаётся
      новый QR;
    - `getResult maps operation states` — `failed.reason` равен canceled, expired или error; `signed` несёт `signId`;
    - `getResult sign session of other iin is stale`;
    - `getResult sign session in rejected list is stale`;
    - `getResult other document is stale`;
    - `foreign session format is stale`;
    - `verify rejects expired cert`, `verify rejects ocsp not good`, `verify rejects missing tsp`;
    - `verify ok returns name only`;
    - мок: прежние тесты с новой сигнатурой; просроченная сессия мока даёт `reason: "expired"`.
  - `sigex-signing.int.test.ts` (`setSigexClientForTests(fake)`, `SIGNATURE_PROVIDER=sigex`, ИИН — через `identityFake`
    из `test/stubs/identity`):
    - `no registration when signer iin missing`;
    - `no registration when deal not signable`;
    - `rejected signature is recorded and registration kept` — при чужом ИИН `sigexRejectedSignIds` содержит `signId`,
      `sigexDocumentId` прежний, `Signature` нет;
    - `cms stored encrypted` — `Signature.signature` начинается с префикса формата `encryptPii` и не содержит ИИН;
    - `issuer in audit` — у `document.signature.added` есть `meta.certIssuer`;
    - `double complete writes once`.
  - `actions.int.test.ts`:
    - каждый новый отказ даёт свой текст `ru.app.deal.sign.errors.*`: `sigexPreparing`, `sigexLimit`,
      `sigexTooLarge`, отменено, срок истёк, сессия устарела, SIGEX недоступен, SIGEX отклонил, сертификат
      недействителен, нет метки времени;
    - ни в одном ответе нет `requestID` и текста SIGEX.
- [ ] **Step 2: Запустить — тесты падают.**
- [ ] **Step 3: Реализовать** провайдер по §3.4–3.5.
  - `startSigning` берёт `rejectedSignIds` из результата `ctx.ensureRegistered()`, то есть уже после возможной
    перерегистрации.
  - `signing.ts`:
    - строит `ctx`: `ensureRegistered: () => ensureRegistered(doc.id, { client: sigexClient(), pdf: () => originalPdfBytes(doc.id), signal, actor })`,
      `sigexDocumentId`, `rejectedSignIds` и `expectedIin` из строки документа и `expectedSigner`. При «Начать»
      `expectedIin` передаётся всегда, при «Я подписал» — только для сессий `sign.*`;
    - `signal` — `AbortSignal.timeout(25_000)` в «Начать» и `AbortSignal.timeout(15_000)` в «Я подписал», только для
      вызовов SIGEX;
    - отказ по ИИН, сроку, OCSP или TSP при sigex вызывает `rejectSigexSignature` с `signId` из результата;
    - для sigex `Signature.signature = encryptPii(cms)`; `meta.certIssuer` пишется в аудит;
    - `failed.reason` переводится в текст `ru.documents.errors`;
    - `SigexError` с kind `timeout` или `unavailable` → `sigexUnavailable`, с kind `rejected` → `sigexRejected`;
      `requestID` идёт только в лог;
    - `qrImage` строится из `qrPayload`, только если провайдер не дал `qrImage`.
- [ ] **Step 4: Тесты; typecheck, lint, `npx vitest run src/modules/documents`. Commit** — `feat(web): подпись через SIGEX — провайдер, сессии, проверки, шифрование CMS`.

### Task 6: Экран подписи — способы, телефон, готовая подпись

**Files:**
- Modify: `apps/web/src/app/(app)/deals/[id]/sign/[docId]/page.tsx` (около строк 67 и 154, `ecpMethods`), `_parts/sign-view.ts`, `_parts/SignArea.tsx`
- Modify: `apps/web/src/features/signing/state.ts` (добавить в `SigningSessionView` поля `mobileLink` и `ready`)
- Modify: `apps/web/src/i18n/ru/app/deal.ts` (раздел подписи ЭЦП):
  - «Открыть eGov Mobile»;
  - «Если приложение не открылось: скопируйте ссылку или отсканируйте QR с другого устройства»;
  - «Скопировать ссылку».

  Если у `CopyButton` из `@/kit` есть свой текст подтверждения, берётся он.
- Test: `_parts/sign-view.test.ts`, новый `_parts/SignArea.test.tsx` (образец — `_parts/ActCopyNote.test.tsx`)

**Interfaces:**
- Consumes: `StartedSigning.mobileLink`, `.ready`, `.qrImage` (Task 5).
- Produces:
  - `methodsFor(device: Device, provider: "mock" | "sigex"): readonly SignMethodChoice[]` — при `sigex` возвращает
    `["EGOV_QR"]` на обоих устройствах, при `mock` — как сейчас;
  - `SignArea` получает `ecpMethods: readonly SignMethodChoice[]` и больше не вычисляет способы из `device` (R3).

- [ ] **Step 1: Тесты.**
  - `methodsFor` — для всех четырёх сочетаний устройства и провайдера.
  - `SignArea`:
    - на телефоне при `mobileLink` главная кнопка — `ButtonLink` «Открыть eGov Mobile» с `href=mobileLink`; рядом
      `CopyButton` со ссылкой и маленький QR;
    - на компьютере — QR, как раньше;
    - при `ready: true` QR нет, сразу «Я подписал».
- [ ] **Step 2: Запустить — тесты падают.**
- [ ] **Step 3: Реализовать.** `page.tsx` считает `methodsFor(device, env().SIGNATURE_PROVIDER)`; кнопки не меньше
  48 px.
- [ ] **Step 4: Тесты; typecheck, lint; `src/i18n/client-imports.test.ts` зелёный. Commit** — `feat(web): экран подписи SIGEX — eGov Mobile на телефоне, готовая подпись`.

### Task 7: Метка режима в базе web и отказ сида

**Files:**
- Modify: `apps/web/prisma/schema.prisma` (`model DeploymentMode { id Int @id @default(1); mode String; createdAt DateTime @default(now()) }`) и миграция
- Create: `apps/web/src/platform/deployment-mode.ts`
- Modify:
  - `apps/web/src/instrumentation.ts`;
  - `apps/web/prisma/seed.ts` — проверка первой операцией, до `seedIdentityUsers` и до сброса в identity;
  - `apps/web/src/seed/seed.ts` — `truncateAll` не трогает `DeploymentMode` (R5);
  - `apps/web/src/seed/retime.ts` — `DeploymentMode` в `SKIP_TABLES`.
- Test: `apps/web/src/platform/deployment-mode.int.test.ts`, `apps/web/src/seed/seed.int.test.ts`

**Interfaces:**
- Produces: `assertDeploymentMode(appEnv: "dev" | "staging" | "prod"): Promise<void>`:
  - таблица пуста, `prod`, база пуста (`isDatabaseEmpty`) — пишет `prod`;
  - таблица пуста, `prod`, база не пуста — отказ «база не пуста и без метки режима: в prod нужна пустая база» (R5);
  - таблица пуста, режим не `prod` — пишет `stand`;
  - строка `prod` при режиме не `prod` — отказ «база боевого режима: запуск в режиме стенда запрещён»;
  - строка `stand` при `prod` — отказ «база стенда: в prod нужна пустая база».

- [ ] **Step 1: Int-тесты.**
  - `empty table records mode` — для `stand` и для `prod` на пустой базе;
  - `prod on unmarked non-empty base refuses`;
  - `prod base refuses staging`;
  - `stand base refuses prod`;
  - `concurrent first start writes one row`;
  - сид: `seed refuses prod marked base` — выходит с ошибкой до любых записей и вызовов identity;
  - сид: `reseed keeps mode row`.
- [ ] **Step 2: Запустить — тесты падают.**
- [ ] **Step 3: Реализовать:** `INSERT … ON CONFLICT DO NOTHING`, затем чтение. `register()` вызывает проверку после
  `checkSignatureConfig()`.
- [ ] **Step 4: Тесты; typecheck, lint. Commit** — `feat(web): метка режима в базе — стенд не стартует на боевой базе`.

### Task 8: Комплект VPS — общий compose и пара стенда, режим каталога

**Files:**
- Create: `tools/standinit/testdata/stand-render.golden` — эталон рендера нынешнего `deploy/vps/compose.yaml`: окружение, тома, `mem_limit`, `depends_on` и `profiles`, слитые по сервисам. Снимается **до** раскладки.
- Modify: `deploy/vps/compose.yaml` — убрать `STAND_*`, моки, лимиты identity, `APP_ENV` и сервис `stand`
- Create: `deploy/vps/compose.stand.yaml`:
  - `APP_ENV=staging` у web, identity и identity-migrate;
  - `STAND_OPEN`, `STAND_*_TOTP_SECRET`, моки SMS, подписи и оплаты;
  - лимиты identity;
  - сервис `stand` с **полной копией** окружения web (якоря YAML между файлами не работают); его `depends_on` и
    `volumes` — как сейчас.
- Modify: `deploy/vps/senim`:
  - `mode_of_dir()`;
  - `compose()` с `-f compose.yaml -f compose.<режим>.yaml`;
  - `need_vars` по обоим файлам;
  - проверка режима во всех командах, кроме `install`, `init` и справки;
  - старый каталог (есть `stand.vars`, нет ни `mode`, ни `SENIM_MODE`) один раз получает файл `mode` со значением
    `stand` и строку `SENIM_MODE=stand`;
  - `cmd_backup` добавляет `mode=<режим>` в `set --` строк манифеста;
  - `cmd_restore` отказывает, если режим набора другой; набор без `mode=` считается `stand`.
- Modify: `deploy/vps/smoke.sh`:
  - `compose()` — пара стенда;
  - проверка новых файлов после install;
  - после первого `up` файл `mode` равен `stand`.
- Test: `tools/standinit/bundle_test.go`, новый `tools/standinit/senim_test.go`

**Interfaces:**
- Produces: `mode_of_dir()` (`stand` или `prod`); `compose()` выбирает пару файлов; файл `$SENIM_DIR/mode`.

- [ ] **Step 1: Эталон.** До правок снять рендер нынешнего `compose.yaml` в `testdata/stand-render.golden` — Go-тестом с
  флагом `-update` или разовой командой, которая записывается в отчёт.
- [ ] **Step 2: Тесты Go.**
  - `TestStandRenderMatchesGolden` — слияние `compose.yaml` и `compose.stand.yaml` по сервисам полностью совпадает с
    эталоном. Правило слияния в тесте: у сервиса из `compose.yaml` файл режима может только добавить ключи
    `environment`; новые сервисы — целиком. Любой другой ключ у существующего сервиса (тома, `depends_on`, лимиты) —
    ошибка теста, поэтому своё слияние не расходится со слиянием docker compose;
  - `TestSeedCommandOneSource` и `TestMemoryBudget` — по паре стенда.
- [ ] **Step 3: Shell-тесты `senim`** (`senim_test.go`).
  - Запуск: `sh deploy/vps/senim` с `SENIM_DIR` во временном каталоге.
  - В `PATH` — поддельные команды:
    - `docker` пишет аргументы в файл и отвечает на `compose ps -q`, на `inspect … Health` (`healthy`) и на
      `volume inspect` (тома нет);
    - `id` возвращает `0`;
    - `uname` возвращает `Linux`.
  - На Windows без `sh` — `t.Skip("гоняет CI")`.
  - Тесты:
    - `mode mismatch refuses`;
    - `old dir becomes stand`;
    - `install and init skip mode check`;
    - `restore refuses other mode`;
    - `restore of set without mode in stand dir is allowed`;
    - `backup writes mode to manifest`.
- [ ] **Step 4: Запустить — тесты падают.**
- [ ] **Step 5: Реализовать.** Отдельный шаг CI для пары стенда не нужен: `smoke.sh` в `vps-smoke` и так делает
  настоящие `senim init` и `up` на паре стенда.
- [ ] **Step 6: `go test ./tools/...`, `go vet`, lint. Commit** — `feat(vps): общий compose и пара стенда, режим каталога`.

### Task 9: Боевой режим — `compose.prod.yaml`, `init --prod`, секреты SIGEX, `senim admin`

**Files:**
- Create: `deploy/vps/compose.prod.yaml`, `deploy/vps/stand.vars.prod.example`
- Modify: `tools/standinit/main.go` (`vars -prod`; стендовый `vars` пишет `SENIM_MODE=stand`, боевой — `SENIM_MODE=prod`), `tools/standinit/main_test.go`
- Modify: `deploy/vps/tools-entrypoint.sh`:
  - `init [--prod] <домен>` пишет файл `mode`;
  - при `--prod` создаёт каталог `secrets/sigex`;
  - в `protected()` добавить `secrets` и `mode`.
- Modify: `deploy/vps/tools.Dockerfile` (удалять из `/bundle` и `stand.vars.prod.example`)
- Modify: `deploy/vps/senim`:
  - `cmd_init --prod` и `cmd_admin`;
  - в prod `cmd_up` делает `compose pull` без `--profile seed` и не запускает `stand`;
  - в prod `reseed` и `memo` отвечают «в боевом режиме сида нет»;
  - права и проверки §4.6.
- Modify: `tools/services/services_test.go` — правило сверки образца prod: образец стенда без `STAND_*_TOTP_SECRET` и без лимитов `IDENTITY_OTP_*`/`IDENTITY_EMAIL_*`, плюс семь ключей владельца и `SENIM_MODE`
- Modify: `.github/workflows/v2.yml` — в `vps-smoke` после сборки образа `senim/tools:local`:
  `docker run --rm --entrypoint standinit -v "$tmp:/out" senim/tools:local vars -prod -domain smoke.test -out /out`
  (в задаче нет Go), затем `docker compose -f deploy/vps/compose.yaml -f deploy/vps/compose.prod.yaml --env-file
  "$tmp/stand.vars" config -q`
- Test: `tools/standinit/main_test.go`, `bundle_test.go`, `senim_test.go`

**Interfaces:**
- Consumes: Task 8 (`compose()`, режим каталога).
- Produces: `standinit vars -prod -domain <d> -out <dir>`; `senim init --prod <домен>`; `senim admin` (телефон
  читается со stdin).

Содержимое `compose.prod.yaml` (§4.2):
- web:
  - `APP_ENV: prod`;
  - `SIGNATURE_PROVIDER: sigex`, `SIGEX_TLS_CERT_FILE: /secrets/sigex/client-cert.crt`,
    `SIGEX_TLS_KEY_FILE: /secrets/sigex/client-key.pem`, том `./secrets/sigex:/secrets/sigex:ro`;
  - `SMS_PROVIDER: http`, `SMS_HTTP_URL: ${SMS_HTTP_URL:-}`, `SMS_HTTP_TOKEN: ${SMS_HTTP_TOKEN:-}`,
    `SMS_SENDER: ${SMS_SENDER:-}`;
  - `PAYMENT_PROVIDER: manual`;
  - `FEATURE_REVIEWS: ${FEATURE_REVIEWS:-}`, `FEATURE_DEAL_PORTFOLIO: ${FEATURE_DEAL_PORTFOLIO:-}`;
  - `V2_ENABLED: "true"`, `FEATURE_SUBMERCHANT_REGISTRY: "true"`;
  - ни одного `STAND_*`.
- identity и identity-migrate: `APP_ENV: prod`; `IDENTITY_OTP_PROVIDER: ${IDENTITY_OTP_PROVIDER:-}`,
  `IDENTITY_EMAIL_PROVIDER: ${IDENTITY_EMAIL_PROVIDER:-}`; лимиты не задаются.
- Ключи владельца задаются только как `${X:-}`. Пустое значение ловит проверка §4.6, а не `need_vars`.
- В `stand.vars.prod.example` и в комментарии рядом: выключенный флаг `FEATURE_*` задаётся явным `false`, пустая
  строка останавливает `senim up`.

- [ ] **Step 1: Тесты.**
  - Комплект и переменные:
    - `TestProdBundleHasNoStand` — в слиянии `compose.yaml` и `compose.prod.yaml` нет `STAND_*`, нет `mock` у
      `*_PROVIDER`, нет сервиса `stand`; у web, identity и identity-migrate стоит `APP_ENV: prod`;
    - `TestProdVarsOmitStandSecrets`;
    - `TestProdVarsEmptyOwnerKeys` — пусты ровно семь ключей;
    - `TestVarsMatchExample` — для каждого режима со своим образцом;
    - `TestVarsRandom` и `TestVarsPassStrictLoaders` для prod — общие загрузчики `pkg/config`, `natsx` и `pii` с
      `APP_ENV=prod` принимают все секреты набора prod;
    - отказ identity на пустых провайдерах — тест в `services/identity/internal/config_test.go`, если его ещё нет.
  - `senim`:
    - `prod up names empty owner keys` — «в stand.vars пусто: SMS_HTTP_URL — данные SMS-провайдера»;
    - `prod up needs sigex files` — нет или пусты `secrets/sigex/client-cert.crt` и `client-key.pem`;
    - `up sets sigex perms` — поддельные `chown` и `chmod`: владелец `root:1000`, каталог 0750, файлы 0640;
    - `prod up skips seed` — `pull` без `--profile seed`, нет `run … stand`;
    - `prod reseed and memo refuse`;
    - `admin reads phone from stdin` — аргументы `docker` содержат `grant-admin --phone +77001234567`, а в аргументах
      `senim` номера нет;
    - `init prod writes mode prod`.
- [ ] **Step 2: Запустить — тесты падают.**
- [ ] **Step 3: Реализовать.** Для администратора, созданного `grant-admin`, отдельной правки входа не нужно: сотрудникам
  имя для обращения не задаётся (`services/identity/internal/display_name.go:19`).
- [ ] **Step 4: `go test ./tools/...`, `go vet`, lint. Commit** — `feat(vps): senim init --prod, compose.prod, секреты SIGEX, senim admin`.

### Task 10: `MaxAge` потока JetStream

**Files:**
- Modify: `pkg/outbox/outbox.go` (`EnsureStream(ctx, js, source, maxAge time.Duration)`) и его вызовы: `services/identity/internal/run.go:258`, `pkg/inbox/inbox_test.go`, `pkg/natsx/natsx_test.go`
- Modify: `services/identity/internal/config.go` (`IDENTITY_STREAM_MAX_AGE`); `pkg/inbox/inbox.go` — комментарий: срока хранения inbox в коде пока нет, очистка — в плане 2; правило порядка сроков остаётся
- Test: `pkg/outbox/outbox_test.go`, `services/identity/internal/config_test.go`

**Interfaces:**
- Produces:
  - `outbox.EnsureStream(ctx, js, source string, maxAge time.Duration) (jetstream.Stream, error)`; `maxAge <= 0` —
    ошибка;
  - `Config.StreamMaxAge time.Duration` — по умолчанию 720h; меньше 168h — ошибка с именем переменной.

- [ ] **Step 1: Тесты.**
  - `TestEnsureStreamSetsMaxAge` (Docker, гоняет CI);
  - `TestEnsureStreamRejectsZeroMaxAge` (без Docker);
  - конфиг: умолчание 720h, `100h` — ошибка, `200h` принято.
- [ ] **Step 2: Запустить — тесты падают.**
- [ ] **Step 3: Реализовать.**
- [ ] **Step 4: `go vet ./...`, lint, `go test ./pkg/outbox/... ./services/identity/...`. Commit** — `feat(go): MaxAge потока outbox — поток identity не растёт без предела`.

### Task 11: Документы — переход в боевой режим и список готовности

**Files:**
- Modify: `docs/deploy/vps.md`:
  - раздел «Переход в боевой режим» по §4.8;
  - в шпаргалке — `senim init --prod` и `senim admin`;
  - в разделе 8 и приложении — режимы и файлы комплекта.
- Modify: `docs/prod-readiness.md`:
  - SIGEX — сделано; остаются `company.processors.signature` и редакция документов;
  - `encryptPii` пока без `kid`;
  - тариф SIGEX Lite — когда сделок больше 20 в месяц;
  - отставание консьюмера, если простой дольше MaxAge;
  - боевой режим VPS — сделано;
  - остаются SMS, почта, реквизиты, хостинг в РК.
- Modify: шапки-комментарии `deploy/vps/compose*.yaml` под три файла (если Task 8–9 их не обновили)

- [ ] **Step 1: Написать.** Команды и имена — ровно такие, как в `senim` после Task 8–9.
- [ ] **Step 2: `grep -n "compose.yaml" docs/deploy/vps.md`** — упоминания согласованы с тремя файлами.
- [ ] **Step 3: Commit** — `docs: переход стенда в боевой режим и обновлённый список готовности к prod`.

---

После Task 11 — полный `npm --prefix apps/web run check`, Go-проверки DoD и итоговое ревью ветки.
