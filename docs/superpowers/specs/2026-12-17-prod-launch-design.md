# Запуск в prod: подпись через SIGEX и боевой режим стенда на VPS

Дата: 17.12.2026, редакция 3 (после ревью 7/10 и повторного 8/10). Автор — основная сессия. Задание владельца: «подготовь проект для
поднятия в production и чтобы prod сервер открывался без пароля, СМСки будут в течение 1–2 дней и тоже подключим».
Почтовый провайдер — тоже до prod: «сначала сделаем провайдера» (ответ владельца 17.12.2026).

Перечень блокеров — [`docs/prod-readiness.md`](../../prod-readiness.md). Эта спека закрывает два из них, которые можно
сделать без данных от основателей:

- **Часть A** — подпись оферты и акта ЭЦП через SIGEX: вместо скелета `SigexClient` — HTTP-клиент по проверенному
  15.12.2026 пути.
- **Часть B** — боевой режим стенда на VPS (`senim init --prod`): `APP_ENV=prod`, без сида, без известных секретов 2FA,
  без открытого стенда, и случайно вернуть стенд на боевые данные нельзя.

Вне спеки (часть C, после документации провайдеров): код входа по SMS (`IDENTITY_OTP_PROVIDER`), почта в `identity`
(`IDENTITY_EMAIL_PROVIDER`) и в web (`EMAIL_PROVIDER`), SMS-уведомления web по формату конкретного провайдера. До части C
боевой режим не стартует и называет недостающее (раздел 5.1).

## 1. Цели и не-цели

Цели:
1. При `SIGNATURE_PROVIDER=sigex` сторона сделки подписывает оферту и акт ЭЦП через eGov Mobile: QR на компьютере,
   кнопка «Открыть eGov Mobile» на телефоне. Сервер сам проверяет подпись и сверяет ИИН сертификата со стороной через
   `identity` (как сейчас для мока).
2. Боевой режим стенда поднимается той же командой `senim` и не может включить моки, сид, известные секреты 2FA или
   открытый вход — ни при первой установке, ни при правке `stand.vars`, ни при восстановлении копии стенда.

Не-цели:
- NCALayer через SIGEX (нужна передача CMS с клиента — отдельный контракт). При `sigex` способ NCALayer не предлагается.
- eGov Business (`eGovBusinessLaunchLink`): директор ТОО подписывает личным сертификатом по `signerIin` (как сейчас),
  ссылка eGov Business не показывается.
- Пакеты, входящие и исходящие SIGEX, карточки (`buildDDC`), вебхуки, архив SIGEX.
- Перенос данных стенда в prod: prod начинается с пустой базы.
- Хостинг в РК, домен, реквизиты ТОО — данные основателей (`prod-readiness.md`, раздел 10).

## 2. Что проверено вживую (15–17.12.2026)

Сертификат системы «ARNA сервер» (RSA 2048, самоподписанный, CN=arna-sigex-client, до 14.12.2028) добавлен в настройки
организации; права — `documentsAccess`, `documentsList`, `documentsSettings`, `organizationSettings`. Путь
`POST /api/egovQr` → `POST dataURLmTLS` → `GET signURLmTLS` → `POST /api` → `POST /api/{id}/data` → `GET /api/{id}`
прошёл. Тариф по API — `subscription: "free"` (SIGEX Start: 40 регистраций документов в месяц, данные для QR до 5 МБ).

Наблюдения, на которые опирается клиент:
- mTLS — только TLS 1.3 на `https://sigex.kz:10443`. Незарегистрированный ключ рвётся на рукопожатии (alert 42
  «bad certificate»). Без нужного права — **HTTP 200** с `{"message":"Access denied","requestID":…}`. Признак ошибки —
  поле `message` в теле, а не код ответа.
- Элемент `signatures[]` из `GET /api/{id}` (документ `CQ0DWMQcPfLhkzyi`, значения не приводятся):
  - `userId` — строка `IIN` + 12 цифр; `businessId` — пустая строка у физлица;
  - `subject` — DN строкой, **содержит ИИН** (RDN `2.5.4.5` SERIALNUMBER); `subjectStructure` — массив RDN, каждый —
    массив объектов `{oid, name, value, valueInB64}`; есть `2.5.4.3` (CN), `2.5.4.4` (SN), `2.5.4.42` (G),
    `2.5.4.5`, `2.5.4.6`;
  - `serialNumber` — 40 hex-знаков; `from`, `until` — миллисекунды; `issuer` — DN издателя;
  - `signId` — число; `storedAt` — миллисекунды; `tsp.timeStamp` — миллисекунды; `ocsp.certStatus` — `"good"`.
- По умолчанию SIGEX регистрирует документ публичным (`settings.private: false`).

## 3. Часть A: путь подписи через SIGEX

### 3.1. Выбор пути

Базовый путь (`/api/egovQr`) держит долгие запросы до действия человека — не подходит для BFF с дедлайнами. Выбран
**путь зарегистрированного документа** (`/api/{id}/egovQr`): документ заранее регистрируется в SIGEX без подписи
(предрегистрация — только по mTLS) во временном хранилище, подпись запускается коротким вызовом, статус читается коротким
`GET`. Он ложится на нынешний экран («Начать» → QR → «Я подписал» → `completeSigning`) без фоновых процессов.

Цена — одна регистрация SIGEX на документ ARNA. Оферта и акт — 2 из 40 в месяц (около 20 сделок). Каждая
перерегистрация (3.3, 3.5) и смоук A3 — ещё по одной.

### 3.2. Вызовы SIGEX

Все — по mTLS на `SIGEX_BASE_URL`, TLS 1.3 (`minVersion`), проверка сертификата сервера включена. Ответ с полем
`message` — ошибка. В журнал — только `requestID`, `message` и имя операции; тела ответов не логируются (в них DN).

| Операция порта | Вызов | Отправляем | Берём |
|---|---|---|---|
| `register` | `POST /api` без `signature` | `title`, `description` — из `ru.documents` (вид и номер документа, без ФИО), `signType: "cms"`, `settings` (3.3) | `documentId` |
| `uploadData` | `POST /api/{id}/data`, `application/octet-stream` | байты PDF из хранилища (файл, чей `Document.sha256`) | `digests["2.16.840.1.101.3.4.2.1"]` (base64 → hex), `tempStorage` |
| `startEgovQr` | `POST /api/{id}/egovQr` | `description` (`t.signingDescription`), `language: "ru"` | `operationId`, `expireAt`, `qrCode` (base64 PNG), `eGovMobileLaunchLink` |
| `operation` | `GET /api/{id}/egovOperation/{operationId}` | — | `status`, `signId`, `errors` |
| `signatures` | `GET /api/{id}` (+ `lastSignId`, не больше 5 страниц) | — | `signatures[]` (поля — раздел 2) |
| `cms` | `GET /api/{id}/signature/{signId}?signFormat=0` | — | `signature` — CMS base64 со встроенными меткой времени и OCSP |

Статусы операции: `new`, `meta`, `data` → ожидание; `done` → подписано (`signId`); `canceled`, `canceledFromEgov` →
отменено; `fail` → ошибка (истечение — `errors.sigex` «eGov signing operation expired» → «истёк срок»). Неизвестный
статус — ошибка «не удалось проверить подпись».

### 3.3. Регистрация документа

Настройки при регистрации: `private: true` (в PDF сделки — ФИО и ИИН сторон),
`tempStorageAfterRegistration: SIGEX_TEMP_STORAGE_DAYS × 86 400 000`. `signaturesLimit`, `unique`, `forceArchive`,
`signersRequirements` не задаём: правила подписей — в ARNA; лимит и уникальность у SIGEX дали бы тупик, если QR
отсканировал не тот человек. Предел временного хранения у SIGEX в документации не назван — значение по умолчанию
(14 дней) проверяет смоук A3; если SIGEX отклонит, умолчание уменьшается до принятого.

Схема web, одна миграция — четыре поля `Document`:
- `sigexDocumentId String?` — id у SIGEX;
- `sigexRegisteredAt DateTime?` — данные загружены и sha256 сверен; документ зарегистрирован, только когда поле задано;
- `sigexClaimAt DateTime?` — кто-то сейчас регистрирует (захват на 30 с);
- `sigexRejectedSignIds Int[] @default([])` — подписи этой регистрации, которые ARNA отвергла (3.5).

`ensureRegistered(doc)` в `signing.ts` — без внешних вызовов под блокировкой или в транзакции:
1. `sigexRegisteredAt` задан и `sigexRegisteredAt + SIGEX_TEMP_STORAGE_DAYS − 1 сутки > now` — вернуть
   `sigexDocumentId`. Иначе, если задан, но срок кончается, — условный сброс полей
   (`WHERE id = $1 AND "sigexDocumentId" = <прежний>`; 0 строк — сбросил другой запрос, аудит не пишется) с аудитом
   `document.sigex.expired` и регистрация заново (ниже).
2. Захват: `UPDATE "Document" SET "sigexClaimAt" = now() WHERE id = $1 AND "sigexRegisteredAt" IS NULL AND
   ("sigexClaimAt" IS NULL OR "sigexClaimAt" < now() - interval '30 seconds')`. 0 строк — конфликт с текстом
   `ru.documents.errors.sigexPreparing` («Документ готовится к подписи — нажмите ещё раз через несколько секунд»).
3. Нет `sigexDocumentId` — `register`, сразу условный `UPDATE … SET "sigexDocumentId" = $2 WHERE id = $1 AND
   "sigexDocumentId" IS NULL` и аудит `document.sigex.registered` (`after: { sigexDocumentId }`) — регистрация
   учтена, даже если дальше сбой.
4. `uploadData` в этот id; hex sha256 из ответа ≠ `Document.sha256` — ошибка, документ не подписывается, аудит
   `document.sigex.mismatch`. Совпало — `sigexRegisteredAt = now()`, `sigexClaimAt = null`.
5. Повтор после сбоя шага 4 (`sigexDocumentId` есть, `sigexRegisteredAt` нет) — снова шаг 4 в тот же id, без новой
   регистрации. Если SIGEX отклоняет повторный `/data` (проверяет смоук A3), — сброс `sigexDocumentId` с аудитом и
   регистрация заново.

6. Ошибка `register` или `uploadData` освобождает захват (`sigexClaimAt = null` в `finally`): повтор сразу идёт снова,
   а не ждёт 30 с.
7. Предел: не больше `SIGEX_MAX_REGISTRATIONS_PER_DEAL` (по умолчанию 4: оферта, акт и по одной перерегистрации)
   регистраций на сделку за календарный месяц — счёт по аудиту `document.sigex.registered`. Больше — конфликт с текстом
   `ru.documents.errors.sigexLimit` («Подпись этой сделки временно недоступна — напишите в поддержку») и `logger.warn`
   с id сделки. Это страховка от любых путей расхода квоты, включая новые версии оферты по кругу.

   **По факту (21.12.2026).** До каждого `register` пишется аудит `document.sigex.attempt`, точный отказ SIGEX —
   `document.sigex.refused`. Попытка без исхода (таймаут, сбой) — неясная: SIGEX мог её засчитать. Предел сделки =
   зарегистрированные за месяц + неясные за 24 часа. Предупреждение о квоте (3.8) — когда зарегистрированных и неясных за
   месяц вместе не меньше 32.

   **По факту (22.12.2026).**
   - Срок хранения считается от записи id: `sigexRegisteredAt` ставится после загрузки PDF, но его значение — время аудита
     `document.sigex.registered`. Поздняя дозагрузка срок не продлевает; вышел срок начатой регистрации — она новая.
   - Документа у SIGEX уже нет: в «Начать» точный отказ на чтение подписей готовой регистрации — условный сброс с аудитом
     `document.sigex.reset` и одна новая регистрация в том же вызове, в пределах лимита сделки (исчерпан — регистрация не
     стирается, ответ `sigexLimit`). Таймаут, сбой, отказ в QR и отказы с HTTP 401, 403, 408, 429 не сбрасывают: они не
     говорят, что документа нет (`isRegistrationUnusable`; то же правило у дозагрузки). По тексту отказа правило сузит смоук.

Итог: два одновременных «Начать» дают одну регистрацию; сбой загрузки не тратит вторую.

### 3.4. Порт и контракт провайдера

`SigexClient` (`apps/web/src/modules/documents/providers/sigex.ts`) — шесть операций таблицы 3.2. Клиент получает
транспорт параметром (`request(method, path, body, signal)`): в тестах — поддельный, в работе — `node:https` с
сертификатом системы.

`SignatureProvider` (`signature.ts`) — итоговые типы:

```ts
export type SignedCert = {
  subjectName: string; // только ФИО: CN, иначе G + SN; без ИИН (3.6)
  serial: string;
  iin?: string; // 12 цифр, из userId без префикса IIN; другой формат — нет ИИН
  issuer: string;
  validFrom: Date; validUntil: Date;
  signedAt: Date; // tsp.timeStamp; без метки времени подпись не принимается
  ocspGood: boolean;
};
export type SigningContext = {
  /** Только для sigex: id регистрации (3.3); мок не вызывает. */
  ensureRegistered(): Promise<string>;
  /** Текущая регистрация документа: null — не зарегистрирован. */
  sigexDocumentId: string | null;
  /** ИИН ожидаемого подписанта (expectedSigner): startSigning — всегда, completeSigning — только для сессии `sign.*`. */
  expectedIin?: string;
};
export type SigningSession = { sessionId: string; method: SignMethod; qrPayload?: string; qrImage?: string; mobileLink?: string; expiresAt: Date; ready?: boolean };
export type SigningResult =
  | { status: "pending" }
  | { status: "signed"; cms: string; method: SignMethod; cert?: SignedCert }
  | { status: "failed"; reason: "canceled" | "expired" | "error" };

export interface SignatureProvider {
  readonly name: "mock" | "sigex";
  startSigning(input: { documentId: string; description: string; sha256: string; method: SignMethod; signer: Signer }, ctx: SigningContext): Promise<SigningSession>;
  getResult(sessionId: string, ctx: SigningContext): Promise<SigningResult>;
  verify(input: { cms: string; sha256: string; cert?: SignedCert }): Promise<VerifiedSignature>;
}
```

- **Мок** ведёт себя как сейчас: `ctx` не использует, `qrImage` строит `signing.ts` из `qrPayload`, `verify` разбирает
  свою CMS.
- **sigex**: `startSigning` → `ctx.ensureRegistered()` → поиск готовой подписи (3.5) → иначе `startEgovQr`;
  `qrImage` = `data:image/png;base64,` + `qrCode`, `mobileLink` = `eGovMobileLaunchLink`. `getResult` → `operation` →
  при `done` → `signatures` (элемент с `signId`) и `cms` → `{ status: "signed", cms, method: "EGOV_QR", cert }`.
  `verify` — чистая функция над `cert`, без вызовов SIGEX: `validFrom ≤ signedAt ≤ validUntil`, `ocspGood`; иначе
  `{ valid: false, reason }`. Возвращает `certSubject = subjectName`, `certSerial`, `certIin`, `signedAt`.
- **Грамматика `sessionId`** для sigex: `^sx1\.([A-Za-z0-9]{1,64})\.(op\.[A-Za-z0-9_-]{1,128}|sign\.\d{1,18})$`
  (документ, затем операция или готовая подпись). Схема zod в `actions.ts` принимает её или формат мока; иное —
  ошибка валидации. `getResult` сверяет id документа из сессии с `ctx.sigexDocumentId` (сессия чужого документа или
  прежней регистрации — «сессия устарела, начните заново»).
- `signing.ts` собирает `ctx` (чтение `sigexDocumentId`, `ensureRegistered`; `expectedSigner` раскрывается при
  «Начать» и в «Я подписал» только для сессии `sign.*`). Символы `operationId` в грамматике сверяет смоук A3. В остальном
  `completeSigning` прежний: `getResult` → `verify` → ИИН через `verifySignerIin` → запись под `lockedState`;
  издатель сертификата (`SignedCert.issuer`) пишется в аудит `document.signature.added` (`meta.certIssuer`).
  Перерегистрация между `getResult` и записью не мешает: та же подпись под тем же sha256 остаётся действительной.

### 3.5. Уже поставленная подпись и отказы

**Подпись есть у SIGEX, но не в ARNA** (человек подписал, а вкладка браузера закрылась или «Я подписал» не нажат;
телефоны часто выгружают вкладку, пока человек в eGov Mobile). `startSigning` для sigex до `startEgovQr` читает
`signatures` текущей регистрации: есть подпись с `userId = "IIN" + ctx.expectedIin` — сессия
`sx1.<doc>.sign.<signId>`, `ready: true`, без нового QR; экран сразу предлагает «Я подписал». Подписи с другим ИИН
и подписи из `sigexRejectedSignIds` не берутся. `getResult` для `sign.*` принимает подпись, только если её `userId`
равен `"IIN" + expectedIin` и её нет в `sigexRejectedSignIds`; иначе — «сессия устарела» (такую сессию сервер не
выдавал), без записи и без изменения регистрации. Так подделанная сессия с `signId` второй стороны ничего не трогает.

**Подпись отвергнута** (ИИН не сторона — QR отсканировал не тот человек; сертификат вне срока; OCSP не `good`; нет
метки времени): ARNA её не записывает; `signId` добавляется в `sigexRejectedSignIds` (условный `UPDATE` с
`array_append`, если его там нет) и аудит `document.sigex.rejected` (`meta: { sigexDocumentId, signId, reason }`).
**Регистрация остаётся**: без `signaturesLimit` и `unique` чужая подпись в ней никому не мешает, а новая регистрация
ради отказа тратила бы квоту. Человек нажимает «Начать» снова и подписывает в той же регистрации.

**По факту (21.12.2026).**
- Одна подпись SIGEX закрывает ровно одну сторону: под блокировкой документа номер сертификата и метка времени
  сравниваются с уже записанными подписями.
- Подпись ключом организации отклоняется: нужна личная ЭЦП.
- Точный отказ SIGEX (`sigexRejected`) в «Я подписал» приходит как `VALIDATION`, и экран предлагает «Начать заново». В
  «Начать» он остаётся `UNAVAILABLE`.

### 3.6. Персональные данные

- `Signature.certSubject` = `SignedCert.subjectName` — только ФИО. Функция разбора DN (`subjectName(structure)`) с
  тестом «в результате нет 12 цифр подряд»; она же выводит имя для листа подписей PDF (`signature-sheet.ts` печатает
  `certSubject`).
- `Signature.signature` (CMS содержит сертификат с ИИН) для sigex хранится зашифрованной `encryptPii` (примитив
  `platform/crypto.ts` для ПДн в базе; `sealValue` — для коротких значений вне сервера, не для хранения). CMS сейчас
  нигде не читается; чтение, когда понадобится, — `decryptPii`. У шифрования web нет `kid` (правило CLAUDE.md — «с
  `kid`»): это известное отклонение, строка в `prod-readiness.md` — при ротации ключа ПДн CMS перешифровывается вместе с
  остальными полями. Тест: строка начинается с префикса формата `encryptPii`, ИИН подписанта в ней открытым нет.
- SIGEX получает PDF сделки (ФИО, ИИН, реквизиты) и хранит его до `SIGEX_TEMP_STORAGE_DAYS`. Это передача ПДн
  обработчику. В prod это уже закрыто кодом: `APP_ENV=prod` не стартует, пока пусто `company.processors.signature`
  (`missingCompanyFields`), а заполняют его основатели вместе с редакцией оферты, политики и согласия. Спека
  добавляет проверку в `env.ts`: `APP_ENV=prod` и `SIGNATURE_PROVIDER=sigex` — `processors.signature` не пуст (тест).

### 3.7. Интерфейс

- Способы ЭЦП считает сервер: в представлении экрана подписи (`SigningDocumentView`) — поле `ecpMethods`. При `sigex`
  — только `EGOV_QR` и на компьютере, и на телефоне; при моке — как сейчас (`methodsFor(device)`).
  `methodsFor(device, provider)` + тест в `sign-view.test.ts`.
- Телефон: главное действие — «Открыть eGov Mobile» (`mobileLink`). Под ней — «Если приложение не открылось:
  скопируйте ссылку или отсканируйте QR с другого устройства» с кнопкой «Скопировать ссылку» и небольшим QR.
  Компьютер — QR и подсказка, как раньше. Сессия `ready` — сразу «Я подписал».
- Тексты — только из `ru.documents` (новые): готовится к подписи (3.3); отменено в приложении; срок QR истёк —
  начните заново; сессия устарела — начните заново; SIGEX недоступен — попробуйте позже; сертификат недействителен
  или отозван; подписи без метки времени не принимаются; подписал не тот человек (есть). Коды SIGEX и `requestID` в
  ответ действия не попадают (тест).

### 3.8. Конфиг, секреты, дедлайны

Переменные web (`src/platform/env.ts`), при `SIGNATURE_PROVIDER=sigex`:

| Переменная | Значение |
|---|---|
| `SIGEX_BASE_URL` | умолчание меняется с `https://sigex.kz` на `https://sigex.kz:10443`; только `https://` (новая проверка) |
| `SIGEX_TLS_CERT_FILE`, `SIGEX_TLS_KEY_FILE` | обязательны (zod — только пути); что файлы есть, не пусты и читаются, проверяет `instrumentation.ts` при старте сервера и называет переменную; содержимое ключа не логируется |
| `SIGEX_TEMP_STORAGE_DAYS` | целое 2–60, по умолчанию 14 |
| `SIGEX_MAX_REGISTRATIONS_PER_DEAL` | целое 2–20, по умолчанию 4 (3.3, шаг 7) |

Дедлайны — общий бюджет действия, остаток передаётся в каждый вызов (`AbortSignal`): «Начать» — 25 с (reveal,
регистрация, чтение подписей, `startEgovQr`), «Я подписал» — 15 с (`operation`, `signatures`, `cms`,
`verifySignerIin`). Edge держит 60 с. Повтор — только у `GET`; `POST` не повторяется.

Квота: при 32-й регистрации за календарный месяц (по аудиту `document.sigex.registered`) — `logger.warn`
«SIGEX: использовано 32 из 40 регистраций». Отказ SIGEX по квоте неотличим без его текста: если смоук или первый
случай покажет текст, он получает отдельное сообщение. Строка в `prod-readiness.md`: «больше 20 сделок в месяц — тариф
SIGEX Lite, решение основателей».

Сертификат и ключ системы — файлы на сервере (`/opt/senim/secrets/sigex/`, раздел 4.4). На машине разработчика —
`C:\Users\User\senim-secrets\sigex\`. В git и CI их нет.

### 3.9. Тесты

- Клиент (`sigex.test.ts`) — с поддельным транспортом по форматам 3.2: каждая операция; каждый статус операции;
  `message` в ответе 200; дедлайн; поиск `signId` на второй странице; нет дайджеста sha256; `userId` не `IIN`+12 цифр
  → `iin` нет.
- `subjectName` — DN с ИИН → только ФИО, нет 12 цифр подряд.
- Провайдер — с поддельным клиентом: `verify` (вне срока, OCSP не `good`, без метки времени); сессия чужого документа
  и подделанная грамматика; готовая подпись → `ready`; подпись с другим ИИН не берётся; отвергнутый `signId` не
  возвращается как `ready`; подделанный `sign.<signId второй стороны>` → «сессия устарела».
- `signing.ts` на тестовой БД (`*.int.test.ts`): два параллельных «Начать» — одна регистрация; сбой `uploadData` и
  повтор — одна регистрация; ошибка регистрации освобождает захват; несовпадение sha256 — отказ и аудит; истекающее
  хранение — перерегистрация, два одновременных — один аудит; отвергнутая подпись — `signId` в
  `sigexRejectedSignIds`, регистрация та же, новой нет; подделанная сессия `sign.*` — ни записи, ни регистрации;
  предел регистраций на сделку; запись CMS зашифрована; повторное «Я подписал» — одна запись.
- `env.ts`: `sigex` без путей сертификата — отказ с именем переменной; `http://` — отказ; prod + `sigex` + пустой
  `processors.signature` — отказ.
- Интерфейс: `methodsFor` с провайдером; на телефоне главное действие — «Открыть eGov Mobile»; ответ действия без
  `requestID`.
- **Смоук A3** (`apps/web/scripts/sigex-smoke.ts`, вручную, с реальным сертификатом): регистрирует тестовый PDF с
  умолчанием срока хранения, повторяет `/data`, печатает QR и ссылку, ждёт подпись, печатает подписанта (ИИН —
  последние 4 цифры). Тратит одну регистрацию из квоты; в CI не запускается.

## 4. Часть B: боевой режим стенда на VPS

### 4.1. Комплект: общий файл и два режима

Наложение одного файла на стендовый не работает: compose подставляет `${X:?}` в каждый файл до слияния, наложение не
удаляет ключи окружения и сервисы. Поэтому комплект раскладывается на три файла (образ `tools`):
- `compose.yaml` — общее: postgres, nats, mesh, edge, cron, backup, identity и web **без** стендовых ключей и без
  сервиса `stand`;
- `compose.stand.yaml` — стенд: `APP_ENV=staging` у web, identity и identity-migrate; `STAND_OPEN`,
  `STAND_*_TOTP_SECRET`; моки SMS, подписи и оплаты; щедрые лимиты кодов identity; сервис `stand` (профиль `seed`);
- `compose.prod.yaml` — prod (4.2).

`senim` выбирает пару по режиму (4.3); `need_vars` проверяет оба выбранных файла. `cmd_up` в prod не делает `pull` и
`run` профиля `seed`; `reseed` и `memo` в prod отказывают («в боевом режиме сида нет»).

### 4.2. Что задаёт `compose.prod.yaml`

| Сервис | prod |
|---|---|
| web | `APP_ENV=prod`; `STAND_*` нет; `SIGNATURE_PROVIDER=sigex`, `SIGEX_TLS_CERT_FILE`, `SIGEX_TLS_KEY_FILE` (смонтированные `secrets/sigex/`); `SMS_PROVIDER=http`, `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_SENDER` из `stand.vars`; `PAYMENT_PROVIDER=manual`; `FEATURE_REVIEWS`, `FEATURE_DEAL_PORTFOLIO` из `stand.vars` (`prod-readiness.md`, раздел 9); `V2_ENABLED=true` — как на стенде; `FEATURE_SUBMERCHANT_REGISTRY=false` — до решения основателей об основании передачи данных (ADR-017; исправлено 28.12.2026) |
| identity, identity-migrate | `APP_ENV=prod`; лимиты кодов не задаются (умолчания сервиса); `IDENTITY_OTP_PROVIDER`, `IDENTITY_EMAIL_PROVIDER` из `stand.vars` |
| stand (сид) | нет |

Тест (Go, рядом с `tools/standinit/bundle_test.go`): разобрать `compose.yaml` + `compose.prod.yaml` и утверждать —
нет ключа `STAND_*`, нет `*_PROVIDER: mock`, нет сервиса `stand`, `APP_ENV=prod` у web, identity, identity-migrate;
для стенда — обратное (стенд не сломан). В CI (задача `vps-smoke`) — `docker compose config` обеих пар с тестовым
`stand.vars`.

### 4.3. Режим закреплён в данных, а не в одной строке

- `init --prod` пишет `SENIM_MODE=prod` в `stand.vars` и файл `$SENIM_DIR/mode` (`prod`, root, 0444). Стендовый `init`
  — `stand`. Все команды, кроме `install`, `init` и справки, отказывают, если `SENIM_MODE` ≠ содержимому `mode`
  («режим stand.vars не совпадает с режимом каталога»).
- Обновление нынешнего стенда (PayLink): `stand.vars` есть, а `SENIM_MODE` и `mode` нет — первая команда один раз
  дописывает `SENIM_MODE=stand` и создаёт `mode` = `stand`. Так перевести каталог в `prod` нельзя: `prod` пишет только
  `init --prod` в пустой каталог. Тест на обновление старого каталога.
- `backup` пишет режим в манифест набора; `restore` отказывает, если режим набора ≠ режиму каталога. Наборы без режима
  в манифесте (сделанные до этой спеки) — `stand`.
- web при старте (`instrumentation.ts`): в базе таблица `DeploymentMode` (одна строка, миграция). Пустая — записать
  `prod`, если `APP_ENV=prod`, иначе `stand`. Строка `prod`, а `APP_ENV` ≠ `prod` — отказ старта
  («база боевого режима: запуск в режиме стенда запрещён»). Строка `stand` при `APP_ENV=prod` — отказ
  («база стенда: в prod нужна пустая база»). **По факту (22.12.2026):** вместе с меткой `prod`, в той же транзакции, в
  пустую базу пишутся типы мебели (`createDefaultFurnitureTypes`, те же, что у сида): сида в prod нет, а без них нет
  плиток заявки и портфолио. Не миграцией: база перестала бы быть пустой и для метки, и для сида стенда.

- Сид стенда (`stand-seed.sh`, `prisma/seed.ts`) идёт мимо `instrumentation.ts`, поэтому сам отказывает при строке
  `prod` в `DeploymentMode` — третья линия защиты для `reseed`, который стирает данные.

Тесты: каждый отказ `senim` (shell-тест в `tools/standinit` или Go-тест обёртки), отказы web и сида (int-тест).

### 4.4. Что пишет `init --prod`

`tools/standinit --prod`:
- секреты, как для стенда (попарно различны), кроме `STAND_OPERATOR_TOTP_SECRET`, `STAND_ADMIN_TOTP_SECRET` и лимитов
  `IDENTITY_OTP_*`, `IDENTITY_EMAIL_*`;
- пустые строки с комментарием для данных владельца: `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_SENDER`,
  `IDENTITY_OTP_PROVIDER`, `IDENTITY_EMAIL_PROVIDER`, `FEATURE_REVIEWS`, `FEATURE_DEAL_PORTFOLIO`;
- каталог `secrets/sigex/`. Сертификат и ключ кладёт владелец (`client-cert.crt`, `client-key.pem`). `senim up`
  выставляет `root:1000` (web работает как `node`, uid/gid 1000), каталог 0750, файлы 0640 — как `check_tls` для edge.

Образец — `deploy/vps/stand.vars.prod.example`; `TestVarsMatchExample` сверяет каждый режим со своим образцом.

### 4.5. Первый администратор

`senim admin` читает телефон со стандартного ввода (номер не остаётся в истории оболочки) и запускает
`identity grant-admin --phone`. 2FA администратор настраивает при первом входе. Проверить в плане: вход по ADR-018
(телефон + имя) для созданного без имени администратора спрашивает имя, а не отказывает. Операторов назначает
администратор в админке.

**По факту (21.12.2026).** В админке операторов не назначить: пользователи там — только для чтения, `GrantRole` роли
сотрудников не выдаёт. Оператора создаёт `senim operator` (`identity grant-operator --phone`) по тем же правилам, что
администратора. Один человек — одна роль сотрудника.

### 4.6. Проверки перед запуском

`senim up` в prod до старта сервисов останавливается с одной строкой на каждую проблему: пустые переменные из 4.4
(«в stand.vars пусто: SMS_HTTP_URL — данные SMS-провайдера»); нет или пусты `secrets/sigex/client-cert.crt`,
`client-key.pem`; нет файлов Cloudflare (как сейчас); режим (4.3). Остальное (моки, слабые секреты, `APP_URL`,
реквизиты) проверяют сами сервисы; `senim up` показывает журнал упавшего.

### 4.7. Поток JetStream

`pkg/outbox.EnsureStream` получает `MaxAge` параметром: `identity` задаёт его из `IDENTITY_STREAM_MAX_AGE` (по
умолчанию 30 суток, при старте — проверка «не меньше 7 суток»). Правило `pkg/inbox`: срок хранения inbox ≥ MaxAge
потока + наибольшая задержка повторной публикации — комментарий и умолчание inbox сверяются в плане. Потребитель,
лежавший дольше MaxAge, теряет события проекции (ADR-013): строка в `prod-readiness.md` (метрика отставания
консьюмера — позже).

### 4.8. Переход стенда в боевой режим

В `docs/deploy/vps.md` — раздел «Переход в боевой режим»: копия стенда (`senim backup`), `senim down`, перенос
`backups/` в архив вне `/opt/senim`, удаление томов `pg-data`, `nats-data`, `storage` и файлов `stand.vars`, `mode`,
`certs/`, `postgres/init/`, `nats/`; затем `senim init --prod <домен>`, сертификаты SIGEX в `secrets/sigex/`,
заполнение `stand.vars`, `senim up`, `senim admin`, `senim operator`.

Не боевое и остаётся в `prod-readiness.md`: копии на том же диске; общий сертификат Authenticated Origin Pulls (для prod
— свой, Zone-level); CA стенда для mTLS внутри сервера; хостинг в РК.

## 5. Порядок работ и проверка

1. A1 — порт, клиент с транспортом, `subjectName`, тесты клиента и провайдера.
2. A2 — миграция `Document`, `ensureRegistered`, `startSigning`/`completeSigning`, шифрование CMS, интерфейс, тексты,
   `env.ts`, `instrumentation.ts`, int-тесты.
3. A3 — смоук; владелец подписывает один тестовый документ (1 из 40).
4. B1 — раскладка комплекта на три файла, `senim` (режим, метка `mode`, `admin`, проверки, отказ `reseed`/`memo`),
   `standinit --prod`, `stand.vars.prod.example`, тест рендера compose, CI `docker compose config`.
5. B2 — `DeploymentMode` в web, `MaxAge` потока, `docs/deploy/vps.md`, `prod-readiness.md`.

Definition of Done — как в CLAUDE.md (Go и web без ошибок, полный `check`). Для части B ещё — тест рендера compose и
прогон `senim init --prod` в контейнере на машине разработчика: `senim up` останавливается с перечнем недостающего.

### 5.1. Что будет после этой спеки

До части C боевой режим не стартует: `identity` без провайдера кода входа и почты отказывает. Владелец видит точный
список недостающего, а открытый вход с кодом на экране в prod невозможен. До переключения сайт остаётся открытым
стендом (`staging`, `STAND_OPEN=true`) с пометкой «тестовый стенд».

## 6. Риски

| Риск | Что делаем |
|---|---|
| Предел временного хранения SIGEX меньше 14 дней | смоук A3 проверяет умолчание; срок — `SIGEX_TEMP_STORAGE_DAYS`; проактивная перерегистрация за сутки до конца |
| Квота 40 регистраций в месяц | одна регистрация на документ; предупреждение на 32-й; тариф Lite — решение основателей |
| Ошибка SIGEX при HTTP 200 | ошибка — поле `message`, проверяется во всех вызовах |
| SIGEX недоступен | подпись не начинается, «попробуйте позже»; сделка не меняется |
| QR отсканировал не тот человек | подпись отвергается, регистрация остаётся (3.5); квота не тратится |
| Подделанная сессия или выпуск версий по кругу | подделка ничего не меняет (3.5); предел регистраций на сделку (3.3, шаг 7) |
| Вкладка закрылась, пока человек в eGov Mobile | «Начать» находит готовую подпись (3.5) |
| Правка `stand.vars` или копия стенда на боевом сервере | метка режима в каталоге, манифесте и базе (4.3) |
