# Запуск в prod: подпись через SIGEX и боевой режим стенда на VPS

Дата: 17.12.2026. Автор — основная сессия. Задание владельца: «подготовь проект для поднятия в production и чтобы
prod сервер открывался без пароля, СМСки будут в течение 1–2 дней и тоже подключим». Почтовый провайдер — тоже до
prod: «сначала сделаем провайдера» (ответ владельца 17.12.2026).

Перечень блокеров — [`docs/prod-readiness.md`](../../prod-readiness.md). Эта спека закрывает два из них, которые можно
сделать без данных от основателей:

- **Часть A** — подпись оферты и акта ЭЦП через SIGEX: вместо скелета `SigexClient` — HTTP-клиент по проверенному
  15.12.2026 пути.
- **Часть B** — боевой режим стенда на VPS (`senim init --prod`): тот же комплект, но `APP_ENV=prod`, без сида, без
  известных секретов 2FA и без открытого стенда.

Что остаётся вне спеки (часть C, после документации провайдеров): код входа по SMS в `identity`
(`IDENTITY_OTP_PROVIDER`), почта в `identity` (`IDENTITY_EMAIL_PROVIDER`) и в web (`EMAIL_PROVIDER`), SMS-уведомления
web по формату конкретного провайдера. До части C `senim up` в боевом режиме не стартует и называет недостающую
переменную — так и задумано (раздел 5.1).

## 1. Цели и не-цели

Цели:
1. При `SIGNATURE_PROVIDER=sigex` сторона сделки подписывает оферту и акт ЭЦП через eGov Mobile: QR на компьютере,
   кнопка «Открыть eGov Mobile» на телефоне. Сервер сам проверяет подпись у SIGEX и сверяет ИИН сертификата со
   стороной (как сейчас для мока).
2. Боевой режим стенда поднимается той же командой `senim`, что и стенд, и не может случайно включить моки, сид или
   открытый вход.

Не-цели:
- NCALayer через SIGEX (нужна передача CMS с клиента — отдельный контракт). При `sigex` способ NCALayer не
  предлагается.
- Пакеты документов, входящие и исходящие SIGEX, карточки электронного документа (`buildDDC`), вебхуки.
- Перенос данных стенда в prod: данные стенда фиктивные, prod начинается с пустой базы.
- Выбор хостинга в РК, домен, реквизиты ТОО — данные основателей (`prod-readiness.md`, раздел 10).

## 2. Что проверено вживую (15.12.2026)

Сертификат системы «ARNA сервер» (RSA 2048, самоподписанный, CN=arna-sigex-client, до 14.12.2028) добавлен в
настройки организации; права — `documentsAccess`, `documentsList`, `documentsSettings`, `organizationSettings`.
Путь `POST /api/egovQr` → `POST dataURLmTLS` → `GET signURLmTLS` → `POST /api` → `POST /api/{id}/data` →
`GET /api/{id}` прошёл: подпись физлица, сертификат НУЦ РК (ГОСТ 2022), метка времени и OCSP есть. Тариф по API —
`subscription: "free"` (SIGEX Start: 40 регистраций документов в месяц, данные для QR до 5 МБ).

Наблюдения, на которые опирается клиент:
- mTLS — только TLS 1.3 на `https://sigex.kz:10443`. Незарегистрированный ключ рвётся на рукопожатии (alert 42
  «bad certificate»). Зарегистрированный без нужного права получает **HTTP 200** с телом
  `{"message":"Access denied","requestID":…}`. Значит, признак ошибки — поле `message` в теле, а не код ответа.
- SIGEX смотрит только на открытый ключ сертификата, остальные поля не учитывает.

## 3. Часть A: путь подписи через SIGEX

### 3.1. Выбор пути

У SIGEX два пути eGov QR:
1. Базовый (`/api/egovQr`): `POST dataURL` и `GET signURL` — долгие запросы, которые держатся до действия человека в
   приложении. Для BFF, где каждый вызов сервера ограничен дедлайном, он не подходит.
2. **Путь зарегистрированного документа** (`/api/{id}/egovQr`): документ заранее регистрируется в SIGEX без подписи
   (предрегистрация — только для систем с mTLS) во временном хранилище. Подпись запускается вызовом с коротким
   ответом, статус читается коротким `GET /api/{id}/egovOperation/{operationId}`. Подпись регистрируется под
   документом самим SIGEX.

Выбран путь 2: он ложится на нынешний поток экрана подписи (кнопка «Начать» → QR → кнопка «Я подписал» →
`completeSigning`), не требует фоновых процессов и долгих соединений. Цена — одна регистрация документа SIGEX на
документ ARNA: оферта и акт сделки — 2 из 40 в месяц на бесплатном тарифе (около 20 сделок).

### 3.2. Вызовы SIGEX (по sigex.kz/support/developers, api-documents и api-egov-basic)

Все — по mTLS на `SIGEX_BASE_URL` (по умолчанию `https://sigex.kz:10443`), JSON, ответ с полем `message` — ошибка.

| Шаг | Вызов | Что отправляем | Что берём |
|---|---|---|---|
| Регистрация | `POST /api` без `signature` | `title` (номер и вид документа, без ФИО), `description`, `signType: "cms"`, `settings` (3.3) | `documentId` |
| Данные | `POST /api/{id}/data`, `Content-Type: application/octet-stream` | байты PDF из хранилища (тот же файл, чей `Document.sha256`) | `digests` — сверка sha256 (3.4), `tempStorage: true` |
| Запуск подписи | `POST /api/{id}/egovQr` | `description` (что подписант увидит в приложении — `t.signingDescription`), `language: "ru"` | `operationId`, `expireAt` (мс), `qrCode` (base64 PNG), `eGovMobileLaunchLink`, `eGovBusinessLaunchLink` |
| Статус | `GET /api/{id}/egovOperation/{operationId}` | — | `status`, `signId`, `errors.egov`, `errors.sigex` |
| Подписи | `GET /api/{id}` (с `lastSignId`, пока массив не пуст) | — | элемент `signatures[]` с нашим `signId` |
| CMS | `GET /api/{id}/signature/{signId}?signFormat=0` | — | `signature` — CMS base64 со встроенными меткой времени и OCSP |

Статусы операции: `new`, `meta`, `data` → «ещё не подписано»; `done` → подписано (`signId`); `canceled`,
`canceledFromEgov` → «отменено в приложении»; `fail` → ошибка (истёк срок — `errors.sigex`
«eGov signing operation expired»). Неизвестный статус — ошибка «не удалось проверить подпись», не «подписано».

### 3.3. Настройки документа при регистрации

- `private: true` — документ виден только подписантам по ИИН, системе с правом `documentsAccess` и руководителю
  организации. По умолчанию SIGEX делает документ публичным, а в PDF сделки есть ФИО и ИИН сторон.
- `tempStorageAfterRegistration` — срок временного хранения в миллисекундах: `SIGEX_TEMP_STORAGE_DAYS × 86 400 000`,
  по умолчанию 14 дней. У SIGEX есть общий предел в днях, числа в документации нет; если срок больше предела,
  регистрация отклоняется с ошибкой — тогда это видно сразу при первой подписи, и срок уменьшают переменной.
- `signaturesLimit: 2` — две стороны сделки; `unique: ["iin"]` — один человек не подписывает дважды.
- `forceArchive` не задаём: бессрочный архив данных у SIGEX не нужен, PDF хранит ARNA.

Если вторая сторона пришла после окончания временного хранения, `POST /api/{id}/egovQr` откажет. Тогда документ
регистрируется заново (новый `sigexDocumentId`), а уже поставленная первой стороной подпись остаётся в базе ARNA
(подписи ARNA — источник правды, SIGEX — средство подписи и проверки). В SIGEX такой документ будет с одной подписью
в каждой из двух регистраций; это допустимо и фиксируется аудитом.

### 3.4. Хранение и порт

Схема web (`prisma/schema.prisma`), одна миграция:
- `Document.sigexDocumentId String?` и `Document.sigexRegisteredAt DateTime?` — регистрация у SIGEX для этой версии
  документа. Новая версия документа (`SUPERSEDED` старой) — новая строка `Document`, значит и новая регистрация.

Порт `SigexClient` (`apps/web/src/modules/documents/providers/sigex.ts`) меняется: SIGEX нужен сам документ, а не
только sha256, и подпись живёт под зарегистрированным документом.

```ts
export interface SigexClient {
  registerDocument(input: { title: string; description: string; pdf: Uint8Array }): Promise<{ sigexDocumentId: string; sha256: string }>;
  startEgovQr(input: { sigexDocumentId: string; description: string }): Promise<{ operationId: string; expiresAt: Date; qrPng: string; mobileLink: string; businessLink: string }>;
  operation(input: { sigexDocumentId: string; operationId: string }): Promise<
    { status: "pending" } | { status: "signed"; signId: number } | { status: "failed"; reason: "canceled" | "expired" | "error" }
  >;
  signature(input: { sigexDocumentId: string; signId: number }): Promise<{ cms: string; iin?: string; bin?: string; subject: string; serial: string; validFrom: Date; validUntil: Date; signedAt: Date; ocspGood: boolean }>;
}
```

- `registerDocument` делает `POST /api` и `POST /api/{id}/data`; `sha256` — из `digests` ответа (OID sha256
  `2.16.840.1.101.3.4.2.1`, base64 → hex). Нет такого дайджеста — ошибка.
- `signature` собирает данные из `GET /api/{id}` (элемент с `signId`) и CMS из `/signature/{signId}`.
  `signedAt` — `tsp.timeStamp`, без метки времени — `storedAt`. `ocspGood` — `ocsp.certStatus === "good"`.

Провайдер (`createSigexProvider`) остаётся без состояния, сессия кодирует оба идентификатора:
`sessionId = "<sigexDocumentId>.<operationId>"`. Проверка `verify` для `sigex` работает по этой паре, а не по
переданной CMS: CMS берётся у SIGEX, сверка «тот ли документ» — по `Document.sigexDocumentId` и sha256 регистрации.

`SignatureProvider.startSigning` получает доступ к байтам PDF и к регистрации через параметры, которые даёт
`signing.ts` (провайдер не ходит в базу сам):
- `ensureRegistered(): Promise<string>` — вернуть `sigexDocumentId` документа, при отсутствии — зарегистрировать.
  Реализация в `signing.ts`: короткая транзакция с `pg_advisory_xact_lock` по id документа, повторное чтение
  `sigexDocumentId`; нет — `registerDocument`, сверка `sha256 === Document.sha256` (не совпало — ошибка, документ не
  подписывается), запись `sigexDocumentId` и аудит `document.sigex.registered` (`after: { sigexDocumentId }`).
  Два одновременных «Начать» дают одну регистрацию.
- Мок `ensureRegistered` не вызывает.

`SigningSession` получает `mobileLink?: string` и `qrImage` от провайдера (`data:image/png;base64,…` из `qrCode`
SIGEX). Свой QR из `qrPayload` строится только для мока. `completeSigning` для `sigex`:
`operation` → `signed` → `signature` → проверки (3.5) → запись `Signature` (как сейчас: `signature` — CMS,
`certSubject`, `certSerial`, `certIinLast4`, `signedAt`, `verified: true`).

### 3.5. Проверки подписи на сервере

Подпись принимается, только если всё верно:
1. Сессия относится к этому документу: `sigexDocumentId` из `sessionId` равен `Document.sigexDocumentId`.
2. Операция `done`, `signId` есть.
3. ИИН сертификата (`userId` SIGEX) сверяет `identity` (`VerifySignerIin`, как сейчас). Нет ИИН — «подписал не тот».
4. Сертификат действовал в момент подписи (`validFrom ≤ signedAt ≤ validUntil`) и `ocspGood`.
5. Издатель — НУЦ РК: проверку цепочки и издателя делает SIGEX при регистрации подписи; клиент дополнительно не
   разбирает CMS. Ограничение издателя `signersRequirements.ca: "nca"` при регистрации не задаём: оно сработает и
   для ЭЦП юрлица ТОО, если нужно — решается отдельно.

### 3.6. Интерфейс

- `methodsFor` зависит и от провайдера: при `sigex` — только `EGOV_QR` и на компьютере, и на телефоне.
- Телефон: под QR — кнопка «Открыть eGov Mobile» (ссылка `mobileLink`), главное действие — она; QR на телефоне не
  показывается крупно (его некому сканировать). Компьютер: QR и подсказка, как раньше.
- Ошибки — тексты из `ru.documents` (новые): отменено в приложении; срок QR истёк — начните заново; SIGEX недоступен —
  попробуйте позже; сертификат недействителен; подписал не тот человек (есть). Никаких кодов SIGEX и `requestID` в
  тексте для человека; `requestID` — в лог.
- Слова «эскроу» и «комиссия» не появляются (сторож есть).

### 3.7. Конфиг и секреты

Переменные web (`src/platform/env.ts`), проверяются при старте, когда `SIGNATURE_PROVIDER=sigex`:

| Переменная | Значение |
|---|---|
| `SIGEX_BASE_URL` | по умолчанию `https://sigex.kz:10443`; только `https://` |
| `SIGEX_TLS_CERT_FILE`, `SIGEX_TLS_KEY_FILE` | обязательны; файлы существуют и читаются при старте (ключ не логируется) |
| `SIGEX_TEMP_STORAGE_DAYS` | целое 1–60, по умолчанию 14 |

Дедлайны: регистрация (`POST /api` + `/data`) — 15 с, остальные вызовы — 5 с (правило CLAUDE.md о дедлайне по
умолчанию). Повтор — только для чтения (`GET`); `POST` не повторяется (неидемпотентен, повтор — лишняя регистрация).

Сертификат и ключ системы — файлы на сервере (`/opt/senim/secrets/sigex/`), в git и CI их нет. На машине разработчика
лежат в `C:\Users\User\senim-secrets\sigex\`.

### 3.8. Тесты

- Клиент — против локального HTTPS-сервера в тесте (vitest), который отвечает по документированным форматам
  (раздел 3.2): регистрация, данные, запуск, каждый статус операции, `message` в ответе 200, обрыв по дедлайну,
  постраничный `GET /api/{id}`, отсутствие дайджеста sha256.
- Провайдер и `signing.ts` — с поддельным `SigexClient` (как сейчас `providers.test.ts`): одна регистрация при двух
  одновременных стартах (интеграционный тест на реальной тестовой БД, `*.int.test.ts`), чужой `sigexDocumentId` в
  сессии, сертификат вне срока, OCSP не `good`, чужой ИИН, отмена, истечение.
- `env.ts`: `sigex` без файлов сертификата — не стартует и называет переменную; `http://` в `SIGEX_BASE_URL` —
  отказ.
- Живая проверка — скрипт вне тестов (`apps/web/scripts/sigex-smoke.ts`), запускается вручную с реальным
  сертификатом: регистрирует тестовый PDF, печатает QR и ссылку, ждёт подпись, печатает подписанта (ИИН — последние
  4 цифры). Тратит одну регистрацию из квоты; в CI не запускается.

### 3.9. Персональные данные

SIGEX получает PDF сделки (ФИО, ИИН, реквизиты сторон) и хранит его во временном хранилище до
`SIGEX_TEMP_STORAGE_DAYS`. Это передача ПДн обработчику: SIGEX нужно добавить в `company.processors` (оферта,
политика ПДн, согласие) — решение и формулировка за основателями; до этого `SIGNATURE_PROVIDER=sigex` в prod
включать нельзя. Строка — в `prod-readiness.md` (раздел 10).

## 4. Часть B: боевой режим стенда на VPS

### 4.1. Режим и как он включается

`senim init --prod <домен>` пишет `stand.vars` с `SENIM_MODE=prod`. `senim up` при `SENIM_MODE=prod` запускает
compose с наложением `compose.prod.yaml` (комплект образа `tools`). Без `--prod` — стенд, как сейчас. Перевести
существующий стенд в prod нельзя командой: `init --prod` требует пустого каталога данных (как первый `init`) —
фиктивные данные стенда в prod не попадают. Порядок для владельца — в `docs/deploy/vps.md`
(«Переход стенда в боевой режим»: копия, `senim down`, удаление томов, `init --prod`).

### 4.2. Что меняет `compose.prod.yaml`

| Сервис | Стенд | prod |
|---|---|---|
| web | `APP_ENV=staging`, `STAND_OPEN=true`, `STAND_*_TOTP_SECRET`, моки SMS, подписи, оплаты | `APP_ENV=prod`; `STAND_*` не задаются; `SIGNATURE_PROVIDER=sigex` + `SIGEX_*` и смонтированные `secrets/sigex/`; `SMS_PROVIDER=http` + `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_SENDER` из `stand.vars`; `PAYMENT_PROVIDER=manual`; `FEATURE_REVIEWS`, `FEATURE_DEAL_PORTFOLIO` из `stand.vars` (решение основателей, `prod-readiness.md`, раздел 9) |
| identity, identity-migrate | `APP_ENV=staging`, щедрые лимиты кодов из `stand.vars` | `APP_ENV=prod`; лимиты не задаются (умолчания сервиса); `IDENTITY_OTP_PROVIDER`, `IDENTITY_EMAIL_PROVIDER` из `stand.vars` |
| stand (сид), memo | есть | нет: сервисы под профилем `seed` в prod не определены |
| cron, edge, mesh, postgres, nats, backup | как есть | как есть |

`senim reseed` и `senim memo` в prod отказывают с понятной строкой («в боевом режиме сида нет»).

### 4.3. Что пишет `init --prod`

`tools/standinit` с флагом `--prod`:
- все секреты, как для стенда (попарно различны), кроме `STAND_OPERATOR_TOTP_SECRET`, `STAND_ADMIN_TOTP_SECRET` и
  лимитов `IDENTITY_OTP_*`, `IDENTITY_EMAIL_*`;
- пустые строки с комментарием для того, что даёт владелец: `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_SENDER`,
  `IDENTITY_OTP_PROVIDER`, `IDENTITY_EMAIL_PROVIDER`, `FEATURE_REVIEWS`, `FEATURE_DEAL_PORTFOLIO`;
- каталог `secrets/sigex/` (0700, root) — сертификат и ключ кладёт владелец (`client-cert.crt`, `client-key.pem`).

### 4.4. Первый администратор

`senim admin <телефон>` — обёртка над `identity grant-admin --phone` (тот же compose, рабочая роль). 2FA
администратор настраивает при первом входе, как все сотрудники. Операторов назначает администратор в админке.

### 4.5. Проверки перед запуском

`senim up` в prod до старта сервисов проверяет и останавливается с одной строкой на каждую проблему:
- пустые переменные из 4.3 («в stand.vars пусто: SMS_HTTP_URL — данные SMS-провайдера»);
- нет файлов `secrets/sigex/client-cert.crt`, `client-key.pem`;
- нет файлов Cloudflare (как сейчас).

Остальное (моки, слабые секреты, `APP_URL`, реквизиты `company.ts`) проверяют сами сервисы при старте — их отказ
уже называет переменную; `senim up` показывает журнал упавшего сервиса.

### 4.6. Поток JetStream

`pkg/outbox.EnsureStream` задаёт `MaxAge` (по умолчанию 30 суток, параметр сервиса) — поток `SENIM_IDENTITY` в prod
не растёт без предела. Срок не меньше срока хранения inbox у потребителей (комментарий в `pkg/inbox`).

### 4.7. Что ещё не боевое и остаётся в `prod-readiness.md`

Копии на том же диске; общий сертификат Authenticated Origin Pulls (для prod — свой, Zone-level); CA стенда для mTLS
внутри сервера (для одного сервера допустимо, решение — в документе); хостинг в РК. Спека их не меняет, документ
обновляется.

## 5. Порядок работ и проверка

1. A1 — порт, клиент и тесты клиента (локальный HTTPS-сервер).
2. A2 — схема, `ensureRegistered`, `completeSigning`, интерфейс (телефон, способы), тексты, `env.ts`.
3. A3 — скрипт живой проверки; владелец подписывает один тестовый документ (1 из 40).
4. B1 — `compose.prod.yaml`, `senim` (режим, `admin`, проверки, отказ `reseed`/`memo`), `standinit --prod`, тесты
   `tools/standinit` и сверка `tools/services`.
5. B2 — `MaxAge` потока, `docs/deploy/vps.md` (переход в боевой режим), `prod-readiness.md`.

Definition of Done — как в CLAUDE.md (Go и web без ошибок, полный `check`). Для части B — прогон `senim init --prod`
в контейнере на машине разработчика (без запуска сервисов: в prod они не стартуют до части C) и проверка, что
`senim up` останавливается с перечнем недостающего.

### 5.1. Что будет после этой спеки

До части C боевой режим не стартует: `identity` без провайдера кода входа и почты отказывает. Так владелец видит
точный список недостающего, а открытый вход с кодом на экране в prod невозможен. Сайт до этого момента работает
открытым стендом (`staging`, `STAND_OPEN=true`) с пометкой «тестовый стенд».

## 6. Риски

| Риск | Что делаем |
|---|---|
| Предел временного хранения SIGEX меньше 14 дней | регистрация отклоняется сразу; срок — переменной `SIGEX_TEMP_STORAGE_DAYS` |
| Квота 40 документов в месяц | одна регистрация на документ; повторной регистрации нет, пока документ во временном хранилище. Счётчик за месяц — в журнале аудита (`document.sigex.registered`); при росте — тариф Lite |
| Ответ SIGEX с ошибкой при HTTP 200 | ошибка — поле `message`, проверяется во всех вызовах |
| SIGEX недоступен | подпись не начинается, текст «попробуйте позже»; сделка не меняется |
| Подпись поставлена, а «Я подписал» не нажат, человек нажал «Начать» заново | новая операция у SIGEX отказала бы (`unique: ["iin"]`). Поэтому `startSigning` для `sigex` сначала читает подписи документа у SIGEX: есть подпись с ИИН ожидаемого подписанта, которой нет в ARNA, — сессия указывает на неё (`sessionId = "<sigexDocumentId>.sign.<signId>"`), экран сразу предлагает «Я подписал». Запись `Signature` — один раз (уникальный индекс `documentId+party`) |
