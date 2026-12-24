# ARNA

Рабочее название продукта — ARNA (до 08.12.2026 — «Сенім»); имя в интерфейсе — только из `src/config/brand.ts`.

Платформа безопасных сделок на мебель на заказ (PWA, интерфейс на русском). Путь сделки по ТЗ MVP v1.0: заказ → отклики и торг → оферта → оплата → работа → сдача с фото → акт приёмки → выплата. Статусы: `CREATED → PAID_HOLD → IN_PROGRESS → READY → ACCEPTED → SPLIT_PAYOUT`, отмена и возврат — `CANCELLED`, `REFUNDED`. Споры разбирает оператор.

**Деньги клиентов никогда не проходят через счета ТОО.** Покупатель вносит на эскроу-счёт сделки в банке ровно цену по оферте X, без доплат. После подписанного акта банк выплачивает мастеру X − гарантию оплаты и клиента 6% и перечисляет эти 6% платформе — это её доход. Возврат — при отмене после оплаты и по спору. Журнал денег (`MoneyTransaction`) — единственный источник правды; суммы — тиыны целыми числами. Банк подключается через интерфейс `PaymentProvider`. Подробно — [docs/bank/01-overview.md](docs/bank/01-overview.md), решения — [ADR-009](docs/adr/009-tz-v1-money-model.md) и [ADR-015](../../docs/adr/015-money-model-six-percent-from-master.md) (проценты).

Состояние: Фаза 1 ТЗ на тестовых данных. Внешние сервисы (SMS, ЭЦП, платежи, e-mail, геокодер, ИИ) стоят за интерфейсами и по умолчанию работают на моках; реальные подключаются переменными окружения (раздел «Режимы провайдеров»). Что осталось до запуска — [docs/prod-readiness.md](../../docs/prod-readiness.md), шаги владельца — [docs/OWNER_TODO.md](docs/OWNER_TODO.md).

## Стек

Next.js 16 (App Router, Server Actions) · React 19 · TypeScript · Tailwind CSS 4 · Prisma 7 + PostgreSQL 17 · zod 4 · Vitest · Playwright. Модульный монолит: [docs/bank/02-architecture.md](docs/bank/02-architecture.md), [ADR-001](docs/adr/001-modular-monolith.md).

## Локальный запуск

Нужны Node.js 22+, Docker и Go (версия — в [README репозитория](../../README.md)).

Сначала — стенд v2 из корня репозитория: вход, сессии и люди сида живут в сервисе `identity`, без него сид останавливается с подсказкой `npm run v2:up`.

```bash
npm run v2:certs            # один раз: сертификаты mTLS в deploy/compose/certs
npm run v2:up               # identity, mesh и остальной стенд в Docker
```

Затем web — из `apps/web`:

```bash
npm install                 # зависимости и prisma generate
cp .env.example .env        # затем добавить пять переменных стенда v2 (ниже); остальным хватает значений по умолчанию
npm run db:up               # Postgres 17 в Docker на порту 5442: базы senim, senim_test, senim_e2e
npm run db:reset            # миграции с нуля + данные стенда
npm run dev                 # http://localhost:3100
```

Пять переменных — `V2_ENABLED`, `MESH_URL`, `MESH_TLS_CERT_FILE`, `MESH_TLS_KEY_FILE`, `MESH_TLS_CA_FILE`: адрес mesh и сертификат web. Значения для стенда v2 — в `e2e-v2/v2.vars.example`; они нужны и сиду, и серверу.

`npm run db:reset` выполняет `prisma migrate reset --force`. Prisma не даёт ИИ-агентам запускать его без явного подтверждения пользователя; агенту (и вообще для уже созданной базы) подходит другой путь:

```bash
npx prisma migrate deploy
APP_ENV=dev npx prisma db seed   # непустую базу сид пересоздаёт (ResetStand в identity + TRUNCATE) только при явном APP_ENV=dev или staging
```

После запуска:

- `/login` — вход по номеру и SMS-коду; на стенде (мок SMS у identity) код показывается на экране. Люди сида входят так же;
  оператор сида — ещё и кодом из приложения по известному секрету TOTP (`OPERATOR_TOTP_SECRET` в `src/seed/data.ts`);
- `/operator/settings` — режим показа имени исполнителя и сценарий до договора (со свежим кодом из приложения).

Демо-режима нет. Данные стенда пересоздаются только сидом из терминала (`npx prisma db seed`), не из интерфейса.

Уже существующий стенд после перехода на сид без демо: люди сида, которых прежний сид заводил «не демо», в базе identity
не помечены засеянными (`seeded = false`), и первый `SeedUsers` откажет всей пачке. Пересоздайте базу identity стенда
(том Postgres стенда) или разово пометьте засеянными людей сида (`UPDATE users SET seeded = true WHERE phone IN (…)` —
телефоны из `src/seed/data.ts`). В боевой базе этого не делать.

Платёжный провайдер новых сделок задаёт `PAYMENT_PROVIDER` (по умолчанию для `APP_ENV=dev` — `mock`). Для показа пути пилота: `PAYMENT_PROVIDER=manual npm run dev`.

Порт 3100 выбран потому, что 3000 на машине разработки занят. Люди и данные сида стенда — [docs/agents/STAND_DATA.md](docs/agents/STAND_DATA.md).

## Проверки

```bash
npm run check        # typecheck + lint + все тесты Vitest
npm run test:unit    # только модульные
npm run test:int     # только интеграционные (на реальной БД)
npm run test:e2e     # Playwright: мобильный и десктопный профиль
npm run quality:crap   # CRAP функций: покрытие полным прогоном + сложность (нужна TEST_DATABASE_URL)
npm run quality:dup    # дубли кода jscpd: клоны и похожие функции со сходством ≥ 0,8
npm run quality:mutate # мутационное тестирование Stryker чистой логики
```

- Инструменты качества (эквиваленты crapper, dryer и mutator из `SKILL.md`), пороги и базовая линия — [docs/quality/README.md](docs/quality/README.md). Отчёты — в `reports/quality/` (не в git).
- Интеграционным тестам нужна `TEST_DATABASE_URL` (база с «test» в имени), сквозным — `E2E_DATABASE_URL` (база с именем `senim_v2web_…`: другую пересев не примет). Примеры — в `.env.example`.
- Playwright сам поднимает сервер на порту 3110 с `APP_ENV=dev` и моками; стенд v2 (`npm run v2:up`) должен уже работать. Сценарии, меняющие данные, и пересев базы (миграции и сид) включает `E2E_FLOWS=1`: [e2e-v2/README.md](e2e-v2/README.md).
- Переходы статусных машин проверяются тестами на каждый разрешённый и запрещённый переход на реальной тестовой БД. Итоги прогонов по фазам — [docs/PROGRESS.md](docs/PROGRESS.md).
- CI (GitHub Actions, `.github/workflows/v2.yml` в корне репозитория, задача `web`): `npm ci`, `typecheck`, `lint`, `test`.

## Фоновые задачи

Очередь — таблица `Job`; обработчики идемпотентны (повтор операций провайдера с тем же ключом и проверка их статуса, push и SMS, напоминания, уборка брошенных файлов, иллюстрации ИИ под флагом).

```bash
npm run jobs                 # один проход очереди
npm run jobs -- --watch      # проход каждые 10 секунд
```

На сервере очередь разбирает контейнер `cron` ([deploy/vps/compose.yaml](../../deploy/vps/compose.yaml)): каждые 10 минут он вызывает `GET /api/cron/run` с заголовком `Authorization: Bearer <CRON_SECRET>`. На другом хостинге нужен свой планировщик — не реже раза в 15 минут.

## Переменные окружения

Полный список с комментариями — `.env.example`; проверка — zod-схема в `src/platform/env.ts` (при ошибке приложение не стартует и перечисляет все проблемы).

| Группа | Переменные | Примечание |
|---|---|---|
| База | `DATABASE_URL`, `TEST_DATABASE_URL`, `E2E_DATABASE_URL` | Тестовые базы — отдельные |
| Приложение | `APP_ENV`, `APP_URL`, `STAND_ACCESS_PASSWORD`, `STAND_OPEN`, `LOG_LEVEL`, `TRUST_PROXY` | `APP_ENV`: `dev` (моки), `staging` (песочница Freedom Pay), `prod` (пилот на `manual`; моки, `freedompay` и пароль стенда запрещены). `STAND_ACCESS_PASSWORD` — basic-auth всего сайта стенда (не короче 16 символов, требует `CRON_SECRET`); `STAND_OPEN=true` — стенд без пароля, в `prod` запрещён; к нему обязательны свои секреты 2FA сотрудников стенда: `STAND_OPERATOR_TOTP_SECRET`, `STAND_ADMIN_TOTP_SECRET` |
| Сервисы v2 | `V2_ENABLED`, `MESH_URL`, `MESH_TLS_CERT_FILE`, `MESH_TLS_KEY_FILE`, `MESH_TLS_CA_FILE` | Связь с `identity` через mesh (gRPC, mTLS): без неё нет ни входа, ни сида |
| Персональные данные | `PII_ENCRYPTION_KEY`, `PII_HASH_KEY` | 32 байта в base64 каждый, разные. Шифрование ИИН/БИН и IBAN мастера (AES-256-GCM) и HMAC для поиска |
| SMS о событиях сделки | `SMS_PROVIDER`, `SMSC_API_KEY`, `SMSC_SENDER`, `SMSC_BASE_URL` | Шлюз SMSC.kz. При `smsc` обязателен `SMSC_API_KEY`; `SMSC_SENDER` можно оставить пустым — тогда имя отправителя из кабинета SMSC.kz. Код входа шлёт не web, а `identity`: `IDENTITY_OTP_PROVIDER`, `IDENTITY_SMSC_API_KEY`, `IDENTITY_SMSC_SENDER` ([ADR-020](../../docs/adr/020-sms-smsc.md)) |
| Подпись ЭЦП | `SIGNATURE_PROVIDER`, `SIGEX_BASE_URL`, `SIGEX_TLS_CERT_FILE`, `SIGEX_TLS_KEY_FILE`, `SIGEX_TEMP_STORAGE_DAYS`, `SIGEX_MAX_REGISTRATIONS_PER_DEAL` | При `sigex` обязательны пути к клиентскому сертификату и ключу (`*_FILE`); файлы проверяются при старте. Адрес — `https://sigex.kz:10443`. Хранение документа в SIGEX — 14 суток (2–60), регистраций на сделку в месяц — 4 (2–20) |
| Файлы | `STORAGE_PROVIDER`, `STORAGE_LOCAL_DIR`, `FILE_URL_SECRET`, `S3_*`, `BLOB_READ_WRITE_TOKEN` | Ссылки на файлы подписываются `FILE_URL_SECRET` |
| ИИ | `AI_ENABLED`, `AI_PROVIDER`, `AI_GATEWAY_API_KEY`, `AI_TEXT_MODEL`, `AI_IMAGE_MODEL`, `AI_MAX_VISUALIZATIONS_PER_REQUEST`, `AI_DAILY_BUDGET_USD` | По умолчанию выключен |
| Платежи | `PAYMENT_PROVIDER`, `FREEDOMPAY_API_URL`, `FREEDOMPAY_MERCHANT_ID`, `FREEDOMPAY_SECRET_KEY`, `FREEDOMPAY_PAYOUT_SECRET_KEY` | См. «Режимы провайдеров» |
| Уведомления | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `EMAIL_PROVIDER`, `EMAIL_FROM` | Без ключей VAPID web push выключен, уведомления в приложении работают |
| Сдача | `GEOCODER_PROVIDER`, `READY_GPS_RADIUS_M` | Радиус мягкой проверки GPS, по умолчанию 500 м |
| Флаги Фазы 1 | `AI_ENABLED`, `FEATURE_PRE_CONTRACT_FLOWS`, `FEATURE_MATERIALS_CALCULATOR`, `FEATURE_REVIEWS`, `FEATURE_DEAL_PORTFOLIO`, `FEATURE_INSPIRATION`, `FEATURE_PUBLIC_SHOWCASE`, `FEATURE_EXECUTOR_HAND_SIGNS_ACT`, `FEATURE_CLIENT_PHONE_CONSENT` | По умолчанию включены только отзывы и портфолио из сделок (`FEATURE_REVIEWS`, `FEATURE_DEAL_PORTFOLIO`), остальное выключено (`src/platform/features.ts`) |
| Фоновые задачи | `CRON_SECRET` | Секрет `/api/cron/run` |

В `NODE_ENV=production` обязательны `PII_ENCRYPTION_KEY`, `PII_HASH_KEY`, `FILE_URL_SECRET`, `CRON_SECRET`, `TRUST_PROXY=true` и явный `APP_ENV`. Код входа для экрана отдаёт `identity` при своём моке (`IDENTITY_OTP_PROVIDER=mock`, `IDENTITY_EMAIL_PROVIDER=mock`), а на стенде с `IDENTITY_OTP_PROVIDER=smsc` — только засеянным людям: SMS им не уходит. Production-сборка web показывает этот код за паролем стенда `STAND_ACCESS_PASSWORD` (весь сайт под паролем, кроме путей уведомлений провайдеров, cron и файлов установки приложения) или при `STAND_OPEN=true`; иначе код скрыт и в журнале — `identity.shown_code.hidden` (`src/modules/identity/shown-code.ts`). Production-сборка вне prod с `SMS_PROVIDER=mock` без пароля и без `STAND_OPEN=true` не стартует. Dev-сервер — без этих требований. При `APP_ENV=prod` запрещены моки SMS, подписи и платежей и пароль стенда, `FILE_URL_SECRET` и `CRON_SECRET` — не короче 32 символов, все четыре секрета различны, `SMSC_BASE_URL` — только `https://`; `PAYMENT_PROVIDER=freedompay` разрешён только при `APP_ENV=staging`. Локально ключи можно не задавать: используются ключи разработки.

## Режимы провайдеров

Каждый внешний сервис — интерфейс с моком и реальной реализацией; выбор — переменной окружения. API сервисов без документации не выдумываются: там интерфейс и TODO.

| Сервис | Переменная | Мок / по умолчанию | Реальная реализация |
|---|---|---|---|
| Платежи (`PaymentProvider`) | `PAYMENT_PROVIDER` | `mock` — тестовые платежи, подтверждаются сразу, пометку «тестовая» видит только оператор (по умолчанию в `dev`) | `manual` — мост к эскроу Freedom Bank: оператор подтверждает каждую операцию номером, датой и сканом банковского документа (по умолчанию в `prod`); `freedompay` — только песочница в `staging` ([07](docs/bank/07-freedompay-integration.md)); `bcc` — интерфейс и TODO. Требования к банку — [03-escrow-integration.md](docs/bank/03-escrow-integration.md) |
| SMS с кодом входа — отправляет `identity` | `IDENTITY_OTP_PROVIDER` | `mock` — SMS не уходит, код на экране стенда | `smsc` — SMSC.kz |
| SMS о событиях сделки — отправляет web | `SMS_PROVIDER` | `mock` — SMS не уходит | `smsc` — SMSC.kz |
| Подпись ЭЦП | `SIGNATURE_PROVIDER` | `mock` — подпись имитируется, интерфейс предупреждает | `sigex` — eGov Mobile через SIGEX (mTLS). Проверка на живом сервисе — `npm run --silent sigex:smoke`, тратит 1 регистрацию из квоты |
| Хранилище файлов | `STORAGE_PROVIDER` | `local` — папка `./storage` | `s3` (любое S3-совместимое, в том числе облако РК), `vercel-blob` (приватное) |
| ИИ-помощник | `AI_ENABLED`, `AI_PROVIDER` | выключен; `mock` — детерминированные ответы | `gateway` — по ключу и моделям владельца |
| E-mail акта | `EMAIL_PROVIDER` | `mock` | выбирает владелец |
| Геокодер адреса | `GEOCODER_PROVIDER` | `mock`; покупатель может указать «моё местоположение» | выбирает владелец |

Провайдер платежей фиксируется в сделке при её создании (`Deal.paymentProvider`): смена `PAYMENT_PROVIDER` влияет только на новые сделки.

## Сценарий показа банку

Показ на 10 минут на стенде (`APP_ENV=staging` или `dev`, `PAYMENT_PROVIDER=manual`, сайт за `STAND_ACCESS_PASSWORD`): одна полная сделка тремя участниками. Покупатель Айгерим Сапарова (+7 700 000 01 01) и мастер Ерлан Жумабаев (+7 700 000 02 01) торгуются и подписывают оферту; у покупателя — «К оплате, без доплат», у мастера — «Гарантия оплаты и клиента (6%)». Покупатель оформляет оплату, оператор Динара Абенова (+7 700 000 00 01) подтверждает «Деньги поступили» тестовым документом; мастер сдаёт работу с фото и GPS; обе стороны подписывают акт; оператор подтверждает «Распоряжение передано в банк», «Выплачено мастеру» и «Доход платформы получен». Затем — история денег из журнала, журнал аудита, спор с заморозкой выплаты и возврат. Подготовка, реплики и запасной план — [docs/bank/05-demo-script.md](docs/bank/05-demo-script.md).

Все входят как обычные люди — по номеру и коду с экрана (мок SMS стенда); Динара — ещё кодом из приложения по секрету стенда (`OPERATOR_TOTP_SECRET` в `src/seed/data.ts`). Перед показом данные стенда пересоздаются из терминала: `APP_ENV=staging npx prisma db seed` (в интерфейсе сброса нет). Сделки стенда на провайдере `mock` помечены «тестовая» только у оператора.

## Установка на телефон

Сайт устанавливается как приложение (PWA): значок на главном экране, открывается без адресной строки, без магазина приложений.

- **Android (Chrome, Edge, Samsung Internet):** на главной странице — плашка «ARNA на экране телефона» с кнопкой «Установить приложение»; у вошедших та же кнопка в меню «Ещё». Кнопка появляется, когда браузер разрешил установку (событие `beforeinstallprompt`), и пропадает в установленном приложении. Плашку можно скрыть — выбор помнится в браузере. Всегда работает и пункт меню браузера «Установить приложение» / «Добавить на главный экран».
- **iPhone и iPad (Safari, Chrome с iOS 16.4):** кнопки установки Apple не даёт — вместо неё подсказка: «Поделиться» → «На экран „Домой“».
- Нужен HTTPS (на `localhost` работает и по http). Без сети установленное приложение показывает страницу «Нет связи» с кнопкой повтора; данные сделок и ответы сервера на телефоне не кэшируются.
- На стенде с паролем (`STAND_ACCESS_PASSWORD`) манифест, значки, `sw.js` и `/offline` отдаются без пароля — браузер запрашивает их без учётных данных (`src/platform/stand-gate.ts`).

Где что лежит: манифест — `src/app/manifest.ts`; значки — `public/icons/` и `src/app/apple-icon.png`, перерисовать: `node scripts/generate-icons.mjs` (цвет из `src/config/brand.ts`); сервис-воркер — `public/sw.js`; регистрация — `src/app/(app)/_shell/PwaSetup.tsx`; тексты — `src/i18n/ru/pwa.ts`. Проверка: Chrome DevTools → Application → Manifest (раздел Installability без ошибок).

## Развёртывание

Деплой, домены, ключи и аккаунты сервисов делает владелец проекта ([docs/OWNER_TODO.md](docs/OWNER_TODO.md)). Как поставить и обновлять сервер, стенд и боевой сайт, — [docs/deploy/vps.md](../../docs/deploy/vps.md). Что мешает боевому запуску — [docs/prod-readiness.md](../../docs/prod-readiness.md). Данные настоящих клиентов — только в облаке в РК ([docs/bank/04-security-and-data.md](docs/bank/04-security-and-data.md), разделы 10–11).

Миграции, удаляющие колонки или таблицы, — отдельным релизом после выкладки кода, который их уже не читает: при раскатке старые экземпляры приложения ещё работают со старой схемой. Исключение — `20261116100000_drop_is_demo` (Ruling P5-4): боевой базы web v2 на момент миграции нет.

## Документы

| Документ | О чём |
|---|---|
| [docs/bank/01-overview.md](docs/bank/01-overview.md) | Продукт, роли, путь сделки, модель денег, провайдеры, флаги |
| [docs/bank/02-architecture.md](docs/bank/02-architecture.md) | Модули, потоки данных, статусная машина, журнал денег, контуры |
| [docs/bank/03-escrow-integration.md](docs/bank/03-escrow-integration.md) | Что нужно от банка: операции, `manual` для Freedom Bank, идемпотентность, подписи, статусы, сбои |
| [docs/bank/04-security-and-data.md](docs/bank/04-security-and-data.md) | Вход, роли, шифрование ИИН и IBAN, деньги, журнал аудита, хранение данных в РК, резервные копии |
| [docs/bank/05-demo-script.md](docs/bank/05-demo-script.md) | Показ на 10 минут |
| [docs/bank/06-bank-api-landscape.md](docs/bank/06-bank-api-landscape.md) | Банки и API эскроу в РК, вопросы к банку |
| [docs/bank/07-freedompay-integration.md](docs/bank/07-freedompay-integration.md) | Freedom Pay в песочнице |
| [docs/bank/openapi.yaml](docs/bank/openapi.yaml) | Предлагаемый контракт с банком (OpenAPI 3.1; предложение платформы, не API банка) |
| [docs/adr/](docs/adr/) | Архитектурные решения; модель денег, статусы и провайдеры — ADR-009, проценты — [ADR-015](../../docs/adr/015-money-model-six-percent-from-master.md) |
| [docs/GLOSSARY.md](docs/GLOSSARY.md) | Термины |
| [docs/PROGRESS.md](docs/PROGRESS.md), [docs/OPEN_QUESTIONS.md](docs/OPEN_QUESTIONS.md), [docs/OWNER_TODO.md](docs/OWNER_TODO.md) | Прогресс, открытые вопросы, шаги владельца |
| [CLAUDE.md](CLAUDE.md), [SKILL.md](SKILL.md) | Правила работы с кодом |
