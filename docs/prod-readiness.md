# Что мешает подняться в прод

Дата: 01.12.2026, обновлено 24.12.2026. Спека — `docs/superpowers/specs/2026-11-30-prod-readiness-merchant-switch-design.md`, разделы 5.9 и 7;
боевой режим и SIGEX — `docs/superpowers/specs/2026-12-17-prod-launch-design.md`.
Только перечень со ссылками на код: деплоя, регистрации сервисов и покупки домена здесь нет. Значения переменных и
реквизитов не выдумываются: нет данных — поле пустое, `APP_ENV=prod` не стартует и называет, чего не хватает.

Ближайший прод — показ продукта платёжному сервису, к которому подключаемся: покупатель платит партнёру, партнёр держит
деньги до приёмки и выплачивает мастеру цену минус гарантию 6%, гарантию — ТОО; через счета ТОО деньги покупателя не
проходят. Полной интеграции оплаты нет, в проде `PAYMENT_PROVIDER=manual`.

## 1. Без этого prod не стартует или не работает главный путь

| Что | Почему | Где в коде |
|---|---|---|
| Реквизиты организации | `APP_ENV=prod` не стартует, пока пусты обязательные поля `company.ts` (все, кроме `email`): «COMPANY: не заполнены реквизиты…» | [`company.ts`](../apps/web/src/config/company.ts), [`env.ts` → `appEnvChecks`](../apps/web/src/platform/env.ts#L290) |
| Отправитель писем в `identity` | `IDENTITY_EMAIL_PROVIDER` допускает только `mock`, а `mock` при `APP_ENV=prod` запрещён: **`identity` в prod не стартует ни с каким значением**, вход невозможен. Ждём от владельца данные и документацию почтового сервиса, после них — код отправителя | [`identity/internal/config.go`](../services/identity/internal/config.go) (`LoadServe`), [`run.go` → `newEmailSender`](../services/identity/internal/run.go) |
| Подпись (SIGEX): код готов, на живом сервисе не проверен | Клиент, регистрация документа, проверка подписи и экран сделаны; тесты — на поддельном транспорте. Осталось: пробная подпись `npm run --silent sigex:smoke` (тратит 1 регистрацию); сценарий с кнопкой «Открыть eGov Mobile» на живых iPhone и Android; `company.processors.signature` (без него prod не стартует) и редакция документов — SIGEX получает PDF сделки с ФИО и ИИН | [`providers/sigex.ts`](../apps/web/src/modules/documents/providers/sigex.ts), [`sigex-registration.ts`](../apps/web/src/modules/documents/sigex-registration.ts), [`scripts/sigex-smoke.ts`](../apps/web/scripts/sigex-smoke.ts) |
| SMS через SMSC.kz: код готов, живой отправкой не проверен | Код входа отправляет `identity`, SMS о событиях сделки — web; тесты — на поддельном сервере. От владельца: ключ API (`SMSC_API_KEY`, без него `senim up` не запускается), деньги на счёте, имя отправителя (`SMSC_SENDER`, можно начать с имени по умолчанию) и `company.processors.sms` (без него prod не стартует). Проверка: `senim sms-check`, затем вход по SMS на стенде — [`docs/deploy/vps.md`](deploy/vps.md), раздел 11 | [`identity/internal/smsc.go`](../services/identity/internal/smsc.go), [`notifications/sms.ts`](../apps/web/src/modules/notifications/sms.ts), [ADR-020](adr/020-sms-smsc.md) |
| Кто и как узнаёт о падении | **Не сделано, условие запуска:** сайт может лежать, а копии — не делаться, и никто об этом не узнает. Нужны: внешняя проверка `https://<домен>/api/v2/healthz` раз в несколько минут, с сообщением на телефон конкретного человека; предупреждение, если последнему набору копий больше суток; предупреждение, когда на диске сервера мало места; предупреждение, когда на счёте SMSC.kz остаётся мало денег: кончатся — на сайт не войдёт никто, а `healthz` останется зелёным. Проверять должны не с самого сервера: упадёт он — промолчит и проверка | [`api/v2/healthz`](../apps/web/src/app/api/v2/healthz/route.ts), [`backup-entrypoint.sh`](../deploy/vps/backup-entrypoint.sh) |
| Платформа v2 включена | Вход и сессии идут через `identity` за mesh (`rpc.ts` без `V2_ENABLED` бросает ошибку). Нужны `V2_ENABLED=true`, `MESH_URL` (https), `MESH_TLS_CERT_FILE`, `MESH_TLS_KEY_FILE`, `MESH_TLS_CA_FILE`. **В комплекте VPS — сделано** ([`compose.yaml`](../deploy/vps/compose.yaml)) | [`platform/rpc.ts#L37`](../apps/web/src/platform/rpc.ts#L37), [`env.ts` → `meshChecks`](../apps/web/src/platform/env.ts#L313) |

До prod желательно:

- **Акт с очень тяжёлыми фото не подпишется.** SIGEX принимает PDF до 5 МБ ([`sigex-registration.ts`](../apps/web/src/modules/documents/sigex-registration.ts), `MAX_PDF_BYTES`), а в акт встаёт до 12 фото сдачи по 1000 px с качеством JPEG 80 ([`data.ts#L90`](../apps/web/src/modules/documents/data.ts#L90)). Больше 5 МБ — «Документ слишком большой…», сделка ждёт поддержку. Нужно понижать качество (или размер) фото, пока акт не уложится в предел.

## 2. Переменные web (`apps/web`) при `APP_ENV=prod`

Проверки — [`src/platform/env.ts`](../apps/web/src/platform/env.ts). Сборка `next build` / образ [`apps/web/Dockerfile`](../apps/web/Dockerfile) (цели `runner` и `migrate`).

| Переменная | Что требуется в prod | Сейчас (стенд) | У кого данные |
|---|---|---|---|
| `APP_ENV` | явно `prod` (в production-сборке без неё сервер не стартует) | `dev` / `staging` | — |
| `DATABASE_URL` | база web в РК | Postgres стенда | хостинг |
| `APP_URL` | адрес боевого домена: от него строятся `sitemap.xml`, строка `Sitemap` в `robots.txt` ([`src/app/robots.ts`](../apps/web/src/app/robots.ts)) и ссылки на документы (`/d/<token>`). **Проверяется при старте:** при `APP_ENV=prod` — `https://` и не localhost / 127.0.0.1, иначе сервер не стартует и называет `APP_URL` ([`env.ts` → `appEnvChecks`](../apps/web/src/platform/env.ts#L290)); умолчание `http://localhost:3100` — только для dev. На стендах (`dev`, `staging`) `robots.txt` закрывает сайт целиком (`Disallow: /`), но строку `Sitemap` с адресом стенда отдаёт — обходчику она ничего не открывает | localhost | домен (основатели) |
| `TRUST_PROXY` | `true` (без IP клиента не работают лимиты входа по IP) | `true` в compose | — |
| `PII_ENCRYPTION_KEY`, `PII_HASH_KEY` | 32 байта base64, из менеджера секретов | dev-значения в `deploy/compose/dev.vars` | менеджер секретов хостинга |
| `FILE_URL_SECRET`, `CRON_SECRET` | обязательны, не короче 32 символов. Все четыре секрета — эти два, `PII_ENCRYPTION_KEY` и `PII_HASH_KEY` — попарно различны. Проверяется при старте | dev-значения | менеджер секретов |
| `STAND_ACCESS_PASSWORD`, `STAND_OPEN` | **запрещены** при prod | стенд | — |
| `SMS_PROVIDER` (+ `SMSC_API_KEY`, `SMSC_SENDER`, `SMSC_BASE_URL`) | `smsc`, `mock` запрещён. Ключ обязателен и без пробелов; имя отправителя — до 11 знаков латиницей или до 15 цифр, можно пусто; `SMSC_BASE_URL` — только `https://`, по умолчанию `https://smsc.kz`. Проверяется при старте | `mock` | ключ SMSC.kz (владелец) |
| `SIGNATURE_PROVIDER` (+ `SIGEX_TLS_CERT_FILE`, `SIGEX_TLS_KEY_FILE`) | `sigex`, `mock` запрещён. Файлы сертификата и ключа проверяются при старте. Необязательные `SIGEX_*` — [`apps/web/README.md`](../apps/web/README.md) | `mock` | сертификат SIGEX (владелец) |
| `PAYMENT_PROVIDER` | по умолчанию `manual`; `mock` запрещён; `freedompay` разрешён только при `staging` | `manual` / `mock` | платёжный партнёр |
| `STORAGE_PROVIDER` (+ `S3_*`) | S3-совместимое хранилище в РК. **Не проверяется при старте**: без переменной файлы пишутся на локальный диск (`./storage`). В комплекте VPS, и в боевом режиме, — пока локальный том `storage`; S3 в РК — позже | `local` | хостинг в РК |
| `EMAIL_PROVIDER`, `EMAIL_FROM` | есть только `mock`, и prod его **не запрещает**: акт приёмки письмом (ТЗ п. 7) в prod никуда не уходит. Почтовый сервис не выбран (TODO в коде) | `mock` | почтовый сервис и домен |
| `GEOCODER_PROVIDER` | есть только `mock` | `mock` | — |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | необязательны; без них push выключен, уведомления в приложении работают | нет | генерируются (`npx web-push generate-vapid-keys`) |
| `AI_*` | ИИ выключен (`AI_ENABLED=false`), флаг Фазы 2 | выключен | — |
| `FEATURE_*` | см. раздел 9 | по умолчанию | — |

Фоновые задачи: `/api/cron/run` с `Authorization: Bearer <CRON_SECRET>` ([`api/cron/run/route.ts`](../apps/web/src/app/api/cron/run/route.ts));
расписание сейчас описано только для Vercel ([`apps/web/vercel.json`](../apps/web/vercel.json)), а Vercel для prod не подходит
(хранение в РК) — на хостинге в РК нужен свой планировщик или процесс `npm run jobs -- --watch` ([`src/jobs.ts`](../apps/web/src/jobs.ts)).
В комплекте VPS, и на стенде, и в боевом режиме, планировщик уже есть — контейнер `cron` ([`deploy/vps/compose.yaml`](../deploy/vps/compose.yaml), каждые 10 мин).

## 3. Переменные `identity` при `APP_ENV=prod`

Конфиг — [`services/identity/internal/config.go`](../services/identity/internal/config.go), общие правила — [`pkg/config`](../pkg/config).

| Переменная | Что требуется в prod |
|---|---|
| `APP_ENV` | `prod` |
| `IDENTITY_APP_DSN`, `IDENTITY_OWNER_DSN` (migrate) | TLS с полной проверкой сертификата (`sslmode=verify-full`) — [`pkg/config/prod.go`](../pkg/config/prod.go) |
| `NATS_URL`, `NATS_USER`, `NATS_PASSWORD` | `tls://`, своя учётная запись, пароль-секрет (ADR-012, [`pkg/natsx`](../pkg/natsx/natsx.go)); конфиг NATS — [`tools/natsconf`](../tools/natsconf) |
| `TLS_CERT_FILE`, `TLS_KEY_FILE`, `TLS_CA_FILE` | сертификаты сервиса от боевого CA (сейчас dev-CA из [`tools/devcerts`](../tools/devcerts)) |
| `IDENTITY_OTP_PROVIDER` (+ `IDENTITY_SMSC_API_KEY`, `IDENTITY_SMSC_SENDER`) | `smsc`, `mock` запрещён; ключ обязателен, имя отправителя можно оставить пустым (раздел 1). В комплекте VPS оба значения берутся из `SMSC_API_KEY` и `SMSC_SENDER` |
| `IDENTITY_EMAIL_PROVIDER` | реального провайдера нет — **блокер** (раздел 1) |
| `IDENTITY_OTP_HMAC_KEY`, `IDENTITY_TOKEN_SIGNING_KEY`, `IDENTITY_TOKEN_KID` | секреты base64 нужной длины, попарно различны; при ротации — `IDENTITY_TOKEN_PREVIOUS_PUBLIC_KEY` |
| `PII_KEKS`, `PII_KEK_CURRENT`, `PII_INDEX_KEY` | ключи конвертного шифрования ПДн и слепого индекса ([`pkg/pii/config.go`](../pkg/pii/config.go)) |
| `IDENTITY_OTP_*`, `IDENTITY_EMAIL_*` (лимиты) | не слабее умолчаний (`requireNotWeaker`); значения стенда из `dev.vars` в prod не пройдут |
| `IDENTITY_RETAIN_*`, `IDENTITY_RETENTION_EVERY` | сроки хранения технических данных (коды, сессии, лимиты, идемпотентность, outbox) — [`retention.go`](../services/identity/internal/retention.go) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | пусто или `https://` |

## 4. Инфраструктура и миграции

- **Стенд для машины разработчика:** [`deploy/compose/compose.yaml`](../deploy/compose/compose.yaml) — все сервисы с `APP_ENV: dev`, базы без TLS (`sslmode=disable`), dev-пароли в [`dev.vars`](../deploy/compose/dev.vars).
- **Показ PayLink — стенд на VPS** ([`deploy/vps/`](../deploy/vps), инструкция — [`docs/deploy/vps.md`](deploy/vps.md), спека — [`2026-12-07-vps-stand-paylink-design.md`](superpowers/specs/2026-12-07-vps-stand-paylink-design.md)): `APP_ENV=staging`, `STAND_OPEN=true`, моки входа, подписи и оплаты, HTTPS за Cloudflare (Origin CA, Full (strict), Authenticated Origin Pulls), секреты генерирует `senim init` на сервере, фоновые задачи — контейнер `cron` каждые 10 мин, ночные копии на диске сервера. Это не prod.
- **Боевой режим VPS — сделан** (`senim init --prod`, [`compose.prod.yaml`](../deploy/vps/compose.prod.yaml), порядок — [`docs/deploy/vps.md`](deploy/vps.md), раздел 10): `APP_ENV=prod`, без моков, сида и открытого входа; лимиты кодов — умолчания identity; режим закреплён в каталоге, наборах копий и базе web; первых сотрудников создают `senim admin` и `senim operator`. Запустится, когда закрыт раздел 1. Не боевое и остаётся: общий сертификат Authenticated Origin Pulls (нужен свой, Zone-level), свой CA `senim-stand-ca` для mTLS внутри сервера, копии на том же диске.
- **Отложено: команда отзыва роли сотрудника.** Снять роль администратора или оператора нечем. Пока запись блокируют прямо в базе ([`docs/deploy/vps.md`](deploy/vps.md), приложение, «Роль выдана не тому номеру»); в аудит это не попадает. Нужна подкоманда identity и команда `senim`: снять роль, отозвать сессии, записать событие и аудит.
- **Поток JetStream identity — срок хранения сделан:** события старше 30 суток удаляются (`IDENTITY_STREAM_MAX_AGE`, не меньше 7 суток). Остаётся риск: получатель, который простоял дольше этого срока, теряет события, и проекция пользователей в web отстаёт. Метрики отставания получателя нет.
- **Журнал действий `identity`** (кто открывал ИИН, менял роли, сбрасывал второй фактор): получателя пока нет, поэтому записи `senim.identity.audit` остаются в таблице outbox базы `identity`, чистка их не удаляет. Когда появится сервис аудита (план 6), он заберёт их, и тогда нужно включить удаление по сроку. До тех пор таблица только растёт.
- **Домен и HTTPS:** в комплекте VPS — сделано: edge принимает HTTPS за Cloudflare, домен задаёт `senim init`; нужен сам боевой домен. На машине разработчика edge (Envoy) слушает обычный HTTP на 8180 ([`envoy/edge.yaml`](../deploy/compose/envoy/edge.yaml)); HSTS web включает в production ([`next.config.ts`](../apps/web/next.config.ts)).
- **mTLS mesh:** [`envoy/mesh.yaml`](../deploy/compose/envoy/mesh.yaml), сертификаты от dev-CA. В комплекте VPS для одного сервера достаточно: CA и сертификаты на 5 лет создаёт `senim init`; отдельный боевой CA — позже.
- **Роли баз:** [`postgres/init`](../deploy/compose/postgres/init), [`tools/dbinit`](../tools/dbinit). В комплекте VPS — сделано: случайные пароли создаёт `senim init`.
- **Миграции:** web — `prisma migrate deploy` (цель `migrate` в [`apps/web/Dockerfile`](../apps/web/Dockerfile)); identity — подкоманда `migrate`. Сид стенда при `APP_ENV=prod` не пишется ([`prisma/seed.ts`](../apps/web/prisma/seed.ts)) — типы мебели новая боевая база получает при первом старте web, **каталог работ и список мастеров на старте пусты**, для показа нужны реальные одобренные мастера.
- **Хранилище файлов:** в комплекте VPS — пока локальный том на диске сервера. Позже — S3-совместимое в РК; образ MinIO не выбран (профиль `storage`, план 4).
- **Хостинг в РК:** не выбран. Закон о ПДн (ст. 12 п. 2, с 25.08.2026 без исключений): базы, файлы, резервные копии и логи с ПДн — в ЦОД в РК; Vercel и Neon не подходят ([правовое исследование, P1](legal/2026-11-07-legal-research.md)). Договор с хостингом — P17 там же.
- **Резервные копии и их ротация:** в комплекте VPS — ночной набор на диске сервера, хранятся 7 последних; вынос с сервера — вручную. План — `pg_dump`/WAL в S3 по расписанию с проверочным восстановлением ([спека v2, раздел 4](superpowers/specs/2026-11-08-platform-v2-architecture-design.md)); срок ротации нужен и для обещанных сроков удаления (раздел 5).
- **Шифрование ПДн в web без `kid`:** `encryptPii` ([`platform/crypto.ts`](../apps/web/src/platform/crypto.ts)) не пишет номер ключа, в том числе у подписей SIGEX (CMS с ИИН). При смене `PII_ENCRYPTION_KEY` все такие поля нужно перешифровать разом; команды для этого нет.
- **Секреты:** менеджер секретов хостинга; dev-значения из `dev.vars` в prod не использовать.

## 5. Тексты обещают больше, чем делает продукт

- **Сроки хранения обещаны, задач удаления нет.** Согласие на ПДн и политика называют сроки (5 лет, 3 года, 12 и 24 месяца — `RETENTION` в [`company-words.ts`](../apps/web/src/i18n/ru/company-words.ts#L130), раздел «Сроки хранения» в [`legal.ts`](../apps/web/src/i18n/ru/legal.ts#L293), [`consent.ts`](../apps/web/src/i18n/ru/consent.ts#L75)), а в коде удаляются только технические данные `identity` ([`retention.go`](../services/identity/internal/retention.go)) и файлы-сироты (`files.cleanupOrphans` в [`src/jobs.ts`](../apps/web/src/jobs.ts)). Нужны задачи удаления и обезличивания по срокам (заявки, учётные записи без сделок, координаты, журналы входов) и ротация бэкапов ([правовое исследование, P8](legal/2026-11-07-legal-research.md)).
- **«Хранение в РК» и сроки зависят от выбора хостинга и от задач удаления.** Политика пишет «Базы данных и файлы площадки хранятся в Республике Казахстан» ([`legal.ts#L310`](../apps/web/src/i18n/ru/legal.ts#L310)) — это правда только после выбора хостинга в РК (раздел 4); сроки — только после задач удаления.
- **Оплата «картой на странице партнёра», а в prod — `manual`.** Оферта: «способами, которые предлагает платёжный партнёр, в том числе банковской картой на странице платёжного партнёра» ([`legal.ts#L140`](../apps/web/src/i18n/ru/legal.ts#L140)); в prod `PAYMENT_PROVIDER=manual` ([`env.ts` → `DEFAULT_PAYMENT_PROVIDER`](../apps/web/src/platform/env.ts#L321)) — страницы оплаты партнёра нет, экран оплаты говорит «Переведите … через платёжного партнёра сервиса. Как перевести — подскажет поддержка» ([`ru/app/deal.ts#L144`](../apps/web/src/i18n/ru/app/deal.ts#L144)), операцию подтверждает оператор. Интеграция — отдельная работа по документации партнёра; `freedompay` — только `staging` ([`payments/providers/freedompay`](../apps/web/src/modules/payments/providers/freedompay/index.ts)).
- **«Деньги в банке под защитой», если партнёр — не банк.** Фраза интерфейса — инвариант `CLAUDE.md` ([`ru/common.ts#L156`](../apps/web/src/i18n/ru/common.ts#L156), [`ru/landing.ts#L20`](../apps/web/src/i18n/ru/landing.ts#L20), [`ru/requests.ts#L205`](../apps/web/src/i18n/ru/requests.ts#L205), карточка сделки — [`ru/app/deal.ts#L87`](../apps/web/src/i18n/ru/app/deal.ts#L87), экран оплаты «Банк подтвердит поступление» — [`ru/app/deal.ts#L148`](../apps/web/src/i18n/ru/app/deal.ts#L148)). Документы уже меняют формулировку по `company.paymentPartner.kind` (следующий пункт), интерфейс — нет. Если партнёр — платёжная организация, нужно решение основателей, как говорить в интерфейсе.
- **Документы по виду партнёра — сделано; название согласия — нет.** Слова о месте денег — одно место, `dealMoneyWords` в [`company-words.ts`](../apps/web/src/i18n/ru/company-words.ts): публичная оферта ([`legal.ts` → `holdSentence`](../apps/web/src/i18n/ru/legal.ts#L69)) и PDF сделки — оферта сделки (пп. 3.2, 3.4, 4.1, 4.2, 6.2, 7.3), акт, расписка и выписка ([`documents/templates`](../apps/web/src/modules/documents/templates)). Вид не указан или банк — «эскроу-счёт банка», «банк перечисляет»; платёжная организация — «счёт платёжного партнёра», в расписке — без «эскроу», «депонент», «бенефициар». Редакция шаблонов — «ред. 2026-12-24». Разделы согласия `BANK_TRANSFER` тоже по виду (`partnerWords`), но его **название и цель** («Согласие на передачу данных банку-партнёру», «Открытие счёта сделки в банке-партнёре…» — [`consent.ts#L92`](../apps/web/src/i18n/ru/consent.ts#L92)) и название вида в «Моих данных» говорят о банке при любом виде: формулировку для платёжной организации решают основатели; правка — новая версия согласия и закреплённый хэш (`consent-text.test.ts`).

## 6. Реквизиты, домен, почта

- Все реквизиты — в [`src/config/company.ts`](../apps/web/src/config/company.ts): `legalName`, `bin`, `legalAddress`, `phone`, `email`, `pdResponsible`, `paymentPartner`, `processors`, `pdAuthority`, `documentsEdition`. Подвал ([`_shell/SiteFooter.tsx`](../apps/web/src/app/%28app%29/_shell/SiteFooter.tsx)), оферта, политика и согласия берут их оттуда; пустое поле — фраза опускается.
- Домена нет: e-mail организации — адрес поддержки из [`brand.ts`](../apps/web/src/config/brand.ts) (почтовый ящик не на домене компании). Когда будет домен — заменить в `brand.ts`/`company.ts` и задать `APP_URL`, `EMAIL_FROM`, `VAPID_SUBJECT`.
- Пока нет `documentsEdition`, у оферты и политики нет строки «Редакция от …».

## 7. Знаки платёжных систем

Файлы и правила — [`apps/web/public/payments/SOURCES.md`](../apps/web/public/payments/SOURCES.md), список — [`_shell/payment-marks.ts`](../apps/web/src/app/%28app%29/_shell/payment-marks.ts).
- Visa и Mastercard — в подвале (официальные файлы).
- Visa Secure (знак 3-D Secure) выдаётся только через VDAM — файла нет; пока его нет, оба знака 3-D Secure (Visa Secure и Mastercard Identity Check) не показываются.
- Mastercard: в подвале Symbol; нужно ли вместо него Acceptance Mark — уточнить у банка или партнёра.

## 8. Платёжный партнёр и интеграция оплаты

- `PAYMENT_PROVIDER=manual`: покупатель переводит через партнёра, оператор подтверждает операцию ([`payments/providers/manual.ts`](../apps/web/src/modules/payments/providers/manual.ts)). Модель денег и журнал (`MoneyTransaction`) не меняются.
- Полная интеграция — провайдер по документации партнёра за интерфейсом `PaymentProvider`; API не выдумываем.
- Наименование и вид партнёра (`company.paymentPartner`) нужны оферте, политике и согласию на передачу данных партнёру.

## 9. Флаги

- Отзывы и портфолио сделок **включены по умолчанию** (`FEATURE_REVIEWS`, `FEATURE_DEAL_PORTFOLIO` — `boolOn` в [`env.ts#L147`](../apps/web/src/platform/env.ts#L147), решение владельца 17.11.2026): в prod они видны. Выключить — `FEATURE_REVIEWS=false`, `FEATURE_DEAL_PORTFOLIO=false`.
- Остальные флаги Фазы 2 ([`platform/features.ts`](../apps/web/src/platform/features.ts)) выключены. Публичная оферта описывает только Фазу 1: **при включении флага Фазы 2 нужна новая редакция оферты** (и `documentsEdition`).

### Вопрос владельцу: отзывы и «работа из сделки» в документах

`reviews` и `dealPortfolio` включены по умолчанию, а публичная оферта ([`legal.ts`](../apps/web/src/i18n/ru/legal.ts)) отзывов и показа сделки в профиле мастера не описывает; перечень данных (`PROCESSED_DATA` в [`company-words.ts`](../apps/web/src/i18n/ru/company-words.ts)) оценки, текста отзыва и выбора, что из сделки видно в профиле, не содержит; раздел «Распространение в общедоступных источниках» (`NOT_PUBLIC`) говорит «Не осуществляется», а отзыв с подписью покупателя виден гостю на странице мастера. Нужен один из вариантов:

1. **Выключить оба в prod** — `FEATURE_REVIEWS=false`, `FEATURE_DEAL_PORTFOLIO=false` в переменных боевого сайта; документы не меняются. Включить позже — вместе с новой редакцией документов.
2. **Дополнить документы** — раздел оферты об отзыве и показе сделки, `PROCESSED_DATA` (оценка, текст отзыва, выбор показа) и `NOT_PUBLIC` (отзыв и выбранное покупателем — публично): новые версии оферты, политики и согласия ПДн (удобно вместе с заполнением реквизитов, которое и так меняет хэши).

Код флагов не меняется, пока нет ответа.

## 10. Данные от основателей

- Юридическое наименование полностью, с «ТОО»; БИН; юридический адрес; телефон; e-mail на домене компании.
- Ответственный за обработку ПДн: ФИО, телефон, e-mail.
- Платёжный партнёр: наименование и вид (банк или платёжная организация). От вида уже зависят оферта, согласия и PDF сделки (раздел 5); если не банк — ещё ответ, как говорить в интерфейсе вместо «деньги в банке под защитой» и как назвать согласие `BANK_TRANSFER` и его цель.
- Отзывы и «работа из сделки» в prod: выключить или дополнить документы (раздел 9, «Вопрос владельцу»).
- Провайдеры: ключ API и имя отправителя SMSC.kz, его юридическое наименование (`company.processors.sms`); почтовый сервис; хостинг в РК; наименование сервиса подписи для документов.
- Дата редакции оферты и политики.
- Наименование уполномоченного органа по ПДн (проверить актуальное).
- Домен (и почтовый сервис).
- От банка или партнёра: файл Visa Secure (VDAM); нужны ли знаки 3-D Secure; Mastercard Symbol или Acceptance Mark ([`SOURCES.md`](../apps/web/public/payments/SOURCES.md)).
- Документация платёжного партнёра и почтового сервиса — без неё клиенты не пишутся.
- Тариф SIGEX: бесплатный — 40 регистраций в месяц, это около 20 сделок (оферта и акт). Сделок больше — нужен тариф Lite.
