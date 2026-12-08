# Стенд на VPS для показа PayLink и реестр субмерчантов — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Владелец поднимает открытый стенд `staging` на VPS (только Docker) из образов GHCR по `https://<домен>` за Cloudflare, а оператор выгружает «Реестр субмерчантов» в формате PayLink.

**Architecture:** CI собирает и сканирует образы `identity`, `web`, `web-migrate`, `web-stand` (сид и памятка) и `tools` (генерация секретов, сертификатов, конфигов; комплект файлов VPS; `crond`), пушит прошедшие скан с тегом `sha-<7>`, а после всех проверок (включая дымовую проверку VPS-варианта) перетегирует их в `main`. На VPS: `tools install` раскладывает комплект в `/opt/senim`, `senim init <домен>` один раз генерирует секреты, `senim up` поднимает compose-стенд: Postgres по TLS, edge с сертификатом Cloudflare Origin CA и Authenticated Origin Pulls. Реестр: новая цель раскрытия в identity с проверкой прав в identity; выгрузка xlsx — `POST` оператора с кодом 2FA в web, за флагом.

**Tech Stack:** Go (connect-go, pgx, buf), Next.js 16 / TypeScript / Prisma 7, Envoy (версия как в `deploy/compose`), Postgres 17, NATS 2, Docker Compose, GitHub Actions + GHCR.

**Spec:** `docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md` (раздел 5 — устройство, 5.2.1 — форматы секретов, 5.7 — реестр). ADR-017.

## Global Constraints

- Стенд: `APP_ENV=staging`, `STAND_OPEN=true`, без `STAND_ACCESS_PASSWORD`; web: `SMS_PROVIDER=mock`, `SIGNATURE_PROVIDER=mock`, `PAYMENT_PROVIDER=mock`; identity: `IDENTITY_OTP_PROVIDER=mock`, `IDENTITY_EMAIL_PROVIDER=mock`. Проверки `APP_ENV=prod` и строгого `staging` (`pkg/config` `strict()`: DSN `sslmode=verify-full`, секреты base64 нужной длины и попарно различные, OTLP пусто или `https://`) не ослаблять ни на строку — выполнять.
- Образы — только `linux/amd64`, имена `ghcr.io/cemeteryplaya/senim-platform/{identity,web,web-migrate,web-stand,tools}`.
- На VPS наружу — только `443` edge. Postgres, NATS, mesh не публикуются.
- Секреты — только в `<SENIM_DIR>/stand.vars` (`600`, root; не монтируется в контейнеры); в git — `deploy/vps/stand.vars.example` без значений; `.gitignore` — `deploy/vps/stand.vars`. Dev-значения (`deploy/compose/dev.vars`, `deploy/compose/postgres/init/*.sql`) на VPS не используются.
- Хуки: никаких путей и команд с «точка + env»; файлы переменных — `*.vars`.
- Реестр — заголовки 13 колонок дословно (спека 5.7), лист `Субмерчанты ` (с пробелом в конце); только мастера `status = APPROVED`, `kycStatus = VERIFIED`, `blockedAt = null`.
- Открытые ИИН/БИН/IBAN/телефон/e-mail — только в файле xlsx, никогда на экране и в логах.
- Тексты интерфейса и памятки — только из `ru`; компоненты — только из `@/kit`; доступность по DoD; без `any`, без `console.log` / `fmt.Println` (в скриптах — `process.stdout.write`).
- DoD: Go — `go vet ./...`, `go tool golangci-lint run ./...`, `go tool buf lint`, `go test ./...` (без `-race` локально); web — `npm --prefix apps/web run typecheck`, `lint`, `test`. Тестовые базы — только `senim_v2web_*` на 5442; не трогать `senim`, `senim_test`, `senim_e2e`; не запускать `npm run db:up`.
- Порты: не занимать 3000, 3100, 5440, 5442 своими серверами; дымовая проверка VPS-compose — `127.0.0.1:8443`; после проверки — `down -v`, каталог проверки (вне репозитория) удалить.
- Коммиты: Conventional Commits по-русски, тело «почему / что / как проверено», последняя строка `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Без пуша. При параллельной работе двух исполнителей — `git add -- <свои пути>` (новые файлы тоже), затем `git commit -- <свои пути>`; `git add .`, `git add -A`, `git commit -a` запрещены; при `index.lock` — повторить через несколько секунд.
- Агент не деплоит и не логинится в GHCR; `docker build`/`docker run` локально — можно.

## Review Focus

1. Сгенерированный `stand.vars` не принимается конфигами (пароль базы с `/` в DSN, ключ не 32 байта, совпадающие секреты) — стенд не стартует. Тест — Task 3 (форматы), Task 5 (дымовая проверка поднимает identity в строгом `staging`).
2. Задачи по расписанию тихо получают 401 (у `crond` нет окружения контейнера). Тест — Task 5: с `CRON_SCHEDULE='* * * * *'` в `senim logs cron` за ≤ 70 с — `200`.
3. Подделка IP: клиентский `X-Forwarded-For` или запрос в обход Cloudflare. Тест — Task 5: три случая из спеки 5.4 (Playwright-сценарий, `ip` события `request.created`).
4. Повторный `init` / `install` / `up` портит данные: `init` перезаписывает ключи, `install` трогает `stand.vars`/`certs`, `up` пересевает. Тесты — Task 3 (`init`), Task 5 (`install`, второй `up` сохраняет заявку).
5. Больше 50 одобренных мастеров и мастер без IBAN/e-mail — все строки в файле, пустые ячейки, «не хватает» на экране. Тест — Task 2.

---

### Task 1: identity — цель раскрытия `SUBMERCHANT_REGISTRY` с проверкой прав в identity

**Files:**
- Modify: `proto/senim/identity/v1/identity.proto` (`enum RevealPurpose`, `message PartyDetails`)
- Modify: `services/identity/internal/reveal.go`, `services/identity/internal/reveal_test.go`
- Regenerate: `gen/go/...` и TS-код web тем способом, что принят в репозитории (найти в `buf.gen.yaml` / `package.json`; руками `gen/` не править)

**Interfaces:**
- Produces: `REVEAL_PURPOSE_SUBMERCHANT_REGISTRY = 4`; `PartyDetails.phone = 10`, `PartyDetails.email = 11` — заполняются только для этой цели. Ошибки: новый код `reveal_actor_required` (`PermissionDenied`, нет `actor_session_token`); существующие `roleForbidden()` → `role_forbidden` (`services/identity/internal/party.go`) и `mfaRequired()`. Имя цели в журнале — `SUBMERCHANT_REGISTRY` (верхний регистр, как `CONTRACT`, `PAYOUT` в `revealPurposeName`). `revealedFields` включает `phone`, `email`. Телефон — `users.phone`; e-mail — `persons.email` только при `email_verified_at IS NOT NULL`.

- [ ] **Step 1: Тесты в `reveal_test.go`** (реальная БД; хелперы пакета — `h.operator()`, `h.admin()`, `h.markMfa`, `h.client()`, фабрики сторон из `party_test.go`):
  - `TestRevealRegistryOperatorWithMfa`: оператор с 2FA, мастер-ТОО с подтверждённым e-mail → `bin_iin`, `signer_iin`, `payout_iban`, `phone`, `email` непустые; `pii.revealed` с целью `SUBMERCHANT_REGISTRY`, в полях есть `phone` и `email`.
  - `TestRevealRegistryUnverifiedEmailEmpty`: e-mail не подтверждён → `email` пуст.
  - `TestRevealRegistryRequiresActor`: без токена → `PermissionDenied`, `reveal_actor_required`; журнала нет.
  - `TestRevealRegistryOperatorWithoutMfa`: → `mfa_required`; журнала нет.
  - `TestRevealRegistryRejectsNonStaff`: мастер и покупатель → `role_forbidden`; журнала нет.
  - `TestRevealRegistryAdmin`: админ с 2FA → разрешено.
  - `TestRevealContractHasNoContacts`: цель `CONTRACT` → `phone`, `email` пусты.
- [ ] **Step 2:** `go test ./services/identity/...` — новые тесты падают.
- [ ] **Step 3:** proto, генерация, реализация в `RevealPartyDetails` (проверки цели — до чтения данных; порядок: токен → роль → 2FA).
- [ ] **Step 4:** `go test ./services/identity/...`, `go tool buf lint`, `go tool buf breaking --against '.git#branch=main'`, `go vet ./services/identity/...`, `go tool golangci-lint run ./services/identity/... ./gen/...` — зелёные; web `npm --prefix apps/web run typecheck` — сгенерированный TS компилируется.
- [ ] **Step 5:** Коммит `feat(identity): цель раскрытия для реестра субмерчантов — только оператор или админ с 2FA`.

### Task 2: web — реестр субмерчантов у оператора

**Files:**
- Create: `apps/web/src/modules/operator/submerchants.ts`, `submerchants.test.ts`, `submerchants.int.test.ts`; экспорт — через `apps/web/src/modules/operator/index.ts`.
- Modify: `apps/web/src/modules/identity/reveal.ts` (+ экспорт из `index.ts` модуля), `apps/web/test/stubs/identity.ts`, `apps/web/test/stubs/identity.test.ts`.
- Modify: `apps/web/src/modules/operator/access.int.test.ts` (обе новые функции — в `ACTIONS`).
- Modify: `apps/web/src/platform/features.ts`, `apps/web/src/platform/env.ts` (+ тесты) — флаг `submerchantRegistry` ↔ `FEATURE_SUBMERCHANT_REGISTRY`, по умолчанию `false`.
- Create: `apps/web/src/app/(app)/operator/submerchants/page.tsx`, `apps/web/src/app/(app)/operator/submerchants/xlsx/route.ts`.
- Modify: `apps/web/src/app/(app)/_shell/nav.ts`, `_shell/nav.test.ts` — пункт `OP.submerchants` в группе `dealsReports` (показывается только при включённом флаге).
- Modify: `apps/web/e2e-v2/web-server.ts` — `FEATURE_SUBMERCHANT_REGISTRY=true` в `env` `webServer` (конфиг `playwright.v2.config.ts` его только импортирует).
- Create/Modify: тексты в `ru` (зона оператора).
- Add: `docs/paylink-requirements/Реестр_субмерчантов_PayLink.xlsx` в git (только этот файл каталога).
- Dependencies: `write-excel-file` (MIT, серверный вход `write-excel-file/node`); devDependency `fflate` (MIT) — чтение zip в тесте. API — через Context7; `npm audit` без critical.

**Interfaces:**
- Consumes: Task 1 — `RevealPurpose.SUBMERCHANT_REGISTRY`, `PartyDetails.phone`, `.email`, коды `reveal_actor_required`, `role_forbidden`, `mfa_required`.
- Produces:
  - `revealForRegistry(actor: CurrentUser, userIds: string[], exportId: string): Promise<PartyDetails[]>` — пачками по 50, `referenceId = "registry:" + exportId`; существующий тип `PartyDetails` (`modules/identity/reveal.ts`) получает `phone: string | null`, `email: string | null`, существующий `revealParties` заполняет их `null`.
  - `SUBMERCHANT_COLUMNS` — 13 заголовков дословно из спеки 5.7 (заголовок 4 — `"БИН ТОО" + " ".repeat(12) + "ИИН ИП"`); `SUBMERCHANT_SHEET = "Субмерчанты "`.
  - `type SubmerchantRow = { legalName: string; legalForm: "ТОО" | "ИП"; binIin: string | null; directorName: string | null; directorIin: string | null; phone: string | null; email: string | null; iban: string | null }`.
  - `listSubmerchants(actor: CurrentUser): Promise<{ executorId: string; legalName: string; legalForm: "ТОО" | "ИП"; binIinLast4: string; ibanLast4: string | null; missing: ("iban" | "email")[] }[]>` — первой строкой `assertOperator(actor)`; без раскрытия: `ExecutorProfile.binIinLast4`, `payoutIbanLast4` (нет → `"iban"`), `User.emailVerifiedAt` (нет → `"email"`). ИИН директора у ТОО identity требует при регистрации (`party.go`), поэтому в «не хватает» его нет; в файле пустая ячейка всё равно допустима.
  - `buildSubmerchantsXlsx(actor: CurrentUser): Promise<{ file: Buffer; rows: number; exportId: string }>` — первой строкой `assertOperator(actor)` и проверка флага; `exportId = crypto.randomUUID()`; раскрывает, строит файл; `recordAudit` `operator.submerchants.exported` с `{ rows, exportId }`.
  - Маршрут `POST /operator/submerchants/xlsx` (обработчик маршрута, не Server Action — файл с `attachment` действие не отдаёт), форма `code` (zod: 6 цифр). Порядок: `requireUser("OPERATOR")` → флаг (выключен — 404) → zod → `verifySecondFactor(user, code)` → `buildSubmerchantsXlsx`. **`requireRecentMfa` не вызывать**: `user` прочитан до проверки кода (`getCurrentUser` кэширован на запрос), и через 5 минут после входа верный код давал бы отказ по кругу; код, проверенный в этом запросе, и есть свежий фактор — написать это в комментарии маршрута. Успех: `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="senim-submerchants-<YYYY-MM-DD по Asia/Almaty>.xlsx"`, `Cache-Control: no-store`. Ошибка кода/2FA — `303` на `/operator/submerchants?error=<код>`, экран показывает текст из `ru` (`mfa_code_reused` — «подождите новый код»); прочие ошибки — `errorResponse` как в `operator/report/csv/route.ts`.

- [ ] **Step 1: Модульные тесты (`submerchants.test.ts`)**
  - `toRow`: ТОО → «ТОО», `binIin` — БИН, `directorIin` — `signerIin`; ИП → «ИП», `directorIin` = `binIin`; самозанятый (значение `LegalForm` из proto) → «ИП», `directorIin` = `binIin`.
  - Строка xlsx: 13 значений по порядку колонок; № с 1; «Лицензируемая категория (если есть)» = «Нет»; ОКЭД, Банк, БИК — пустые; телефон `+77011234567` → `+7 701 123 45 67`, нестандартный — как есть.
  - Нет IBAN / e-mail → ячейки пустые; `listSubmerchants`: нет `payoutIbanLast4` / `emailVerifiedAt` → `missing` содержит `"iban"` / `"email"`.
  - Файл: распаковать `fflate`, `xl/workbook.xml` — имя листа ровно `Субмерчанты `; строка 1 — ровно `SUBMERCHANT_COLUMNS`; наименование `=HYPERLINK("x")` записано строковой ячейкой без элемента `<f>`.
  - `SUBMERCHANT_COLUMNS` совпадают с заголовками закоммиченного шаблона (чтение `docs/paylink-requirements/Реестр_субмерчантов_PayLink.xlsx` тем же `fflate`).
- [ ] **Step 2: Подделка identity** (`test/stubs/identity.ts` + тест по образцу блока «второй фактор (как mfa.go)»): повторяет Go из Task 1 — без токена `reveal_actor_required`, чужая роль `role_forbidden`, без 2FA `mfa_required`, `phone`/`email` только для этой цели, имена полей в аудите, предел 50.
- [ ] **Step 3: Интеграционный тест (`submerchants.int.test.ts`, `senim_v2web_test`)**
  - В выгрузку попадают только `APPROVED` + `VERIFIED` + не заблокированные; `PENDING`, `REJECTED`, KYC не `VERIFIED`, заблокированный — нет.
  - 51 одобренный мастер → 51 строка (Review Focus 5).
  - Мастер и покупатель → `FORBIDDEN`; оператор без 2FA → ошибка 2FA; флаг выключен → отказ.
  - После выгрузки — аудит `operator.submerchants.exported` с `rows` и `exportId`.
  - Маршрут (`route.int.test.ts` рядом с маршрутом или в модуле — по образцу существующих тестов маршрутов): оператор, второй фактор пройден 10 минут назад, верный код → 200 и файл; неверный код → `303` на `?error=…`; без сессии → 401/редирект по общим правилам.
- [ ] **Step 4:** реализация. Экран: заголовок, пояснение (ОКЭД, банк, БИК дописываются перед отправкой; телефон и e-mail — учётной записи мастера); список (наименование, форма, `…1234` ИИН/БИН, `…5678` IBAN, «не хватает: …»); форма с полем кода 2FA и одним главным действием «Скачать реестр (xlsx)»; пустой список — обучающий пустой экран; «Назад» — на главную оператора; флаг выключен — 404.
- [ ] **Step 5:** e2e в `apps/web/e2e-v2/` по образцу существующих сценариев оператора: оператор с 2FA открывает экран, вводит код (ждать следующий шаг TOTP после кода входа — хелпер существующих сценариев денег/споров), получает файл с `content-type` xlsx. Флаг — в `env` `webServer` `apps/web/e2e-v2/web-server.ts` (в Files задачи).
- [ ] **Step 6:** `typecheck`, `lint`, точечные тесты зелёные. Коммит `feat(web): реестр субмерчантов PayLink у оператора`.

### Task 3: `tools/standinit` — секреты стенда и сертификат Postgres

**Files:**
- Create: `tools/standinit/main.go`, `tools/standinit/main_test.go`
- Modify: `tools/devcerts/main.go` (+ тест) — флаги `-ca-name` (по умолчанию `senim-dev-ca`) и `-days` (по умолчанию 365); dev-поведение без флагов не меняется.
- Create: `deploy/vps/stand.vars.example` (ключи без значений, с комментариями формата)
- Modify: `.gitignore` — `deploy/vps/stand.vars`
- Modify: `tools/services/services_test.go` — `stand.vars.example` содержит все ключи `deploy/compose/dev.vars`, кроме `MINIO_*`; `TestDockerfilesUseToolchain` охватывает и `deploy/vps/tools.Dockerfile` (если файла ещё нет — тест его пропускает до Task 4).

**Interfaces:**
- Produces: `standinit vars -domain <домен> -out <каталог>` — пишет `stand.vars` (`0600`) и `postgres/init/01-web.sql`; отказ, если `stand.vars` уже есть. `standinit postgres-cert -certs <каталог certs> -days <дни>` (по умолчанию 1825) — выпускает `postgres.pem`, `postgres-key.pem` (SAN `postgres`) от `ca.pem` + `ca-key.pem` из этого каталога (их выпускает `devcerts`). Порядок вызовов — в `init.sh` (Task 4).
- Форматы `stand.vars` — спека 5.2.1, дословно: пароли баз — hex 32 байт; `*_NATS_PASSWORD` — std-base64 32 байт; `WEB_PII_ENCRYPTION_KEY`, `WEB_PII_HASH_KEY`, `IDENTITY_TOKEN_SIGNING_KEY`, `IDENTITY_OTP_HMAC_KEY`, `IDENTITY_PII_INDEX_KEY` — std-base64 ровно 32 байт; `IDENTITY_PII_KEKS=k1:<base64 32>`, `IDENTITY_PII_KEK_CURRENT=k1`; `WEB_FILE_URL_SECRET`, `WEB_CRON_SECRET` — hex 32 байт; лимиты `IDENTITY_OTP_*`/`IDENTITY_EMAIL_*` — значения из `deploy/compose/dev.vars`; `OTEL_EXPORTER_OTLP_ENDPOINT=` пусто; `SENIM_DOMAIN`, `SENIM_TAG=main`, `SENIM_IMAGE_PREFIX=ghcr.io/cemeteryplaya/senim-platform`, `CRON_SCHEDULE=*/10 * * * *`, `STAND_OPERATOR_TOTP_SECRET`, `STAND_ADMIN_TOTP_SECRET` (base32 без `=`, 20 байт). Длины сверить с `services/identity/internal/config.go`, `pkg/natsx`, `apps/web/src/platform/env.ts`.

- [ ] **Step 1: Тесты**
  - `TestVarsFormats`: каждый ключ — по таблице формата; пароли баз подставлены в `postgres://u:<p>@h:5432/d` проходят `url.Parse` и равны `url.PathEscape`-версии; ключи 32 байт декодируются ровно в 32; все секреты попарно различны; два запуска дают разные значения; ключи совпадают с `dev.vars` (кроме `MINIO_*`) плюс добавленные.
  - `TestRefusesExistingVars`: `stand.vars` есть → ошибка, файл не изменён байт в байт, новых файлов нет (Review Focus 4).
  - `TestWebInitPasswordMatches`: `01-web.sql` содержит роль `web` с паролем `WEB_DB_PASSWORD` (как `tools/dbinit/main_test.go` для dev).
  - `TestPostgresCertSAN`: CA теста — `tlsx` с именем `senim-stand-ca` (другой `main`-пакет `devcerts` из теста не вызвать); сертификат проверяется цепочкой `ca.pem` для имени `postgres`, срок — по `-days`.
  - `TestDomainValidated`: пустой домен, со схемой, путём или портом → ошибка.
  - `devcerts`: `-ca-name`, `-days` применяются; без флагов — как раньше.
- [ ] **Step 2:** тесты падают; реализация (`crypto/rand`; сертификаты — `pkg/tlsx`, как `devcerts`).
- [ ] **Step 3:** `go test ./tools/...`, `go vet ./tools/...`, `go tool golangci-lint run ./tools/...` — зелёные. Коммит `feat(tools): standinit — секреты и TLS Postgres для стенда на VPS`.

### Task 4: образы `tools` и `web-stand`, памятка PayLink

**Files:**
- Create: `deploy/vps/tools.Dockerfile` — сборка `devcerts`, `natsconf`, `dbinit`, `standinit` (Go из `toolchain` `go.mod`, как `services/*/Dockerfile`); финальный образ `alpine` с `wget`, `ssl_client` и `tzdata`; `/bundle` = `deploy/vps/{compose.yaml,senim,envoy/}`, `deploy/compose/envoy/{mesh.yaml,healthcheck.sh}`, скрипты; `ENTRYPOINT` — `deploy/vps/tools-entrypoint.sh`.
- Create: `deploy/vps/tools-entrypoint.sh` — команды `install` (копирует `/bundle` в `/out`, не трогая `stand.vars`, `certs/`, `tls/`, `backups/`, `postgres/`, `nats/`), `init <домен>` (`set -e`: `standinit vars` → `devcerts -out /out/certs -ca-name senim-stand-ca -days 1825` → `standinit postgres-cert` → `dbinit -vars /out/stand.vars -out /out/postgres/init/00-roles.sql` → `natsconf -vars /out/stand.vars -out /out/nats/nats.conf`), `cron` (пишет `/etc/crontabs/root` `600` с подставленными `CRON_SCHEDULE` и `CRON_SECRET` — в compose `CRON_SECRET: ${WEB_CRON_SECRET}`; вывод задания — в `/proc/1/fd/1`, затем `crond -f`).
- Modify: `apps/web/Dockerfile` — цель `stand`: `FROM deps`, `COPY apps/web/ ./`, `RUN mkdir -p storage && chown node:node storage`, `USER node`, `CMD` — `npx prisma db seed -- --if-empty`.
- Create: `apps/web/src/seed/memo.ts`, `memo.test.ts`; `apps/web/scripts/stand-memo.ts` (тонкая обёртка, `process.stdout.write`), npm-скрипт `stand:memo`; тексты памятки — `ru` (зона `stand`).
- Modify: `apps/web/src/modules/identity/mfa.ts` — экспорт существующей `otpauthUrl` (через `index.ts`), без второй реализации.
- Modify: `apps/web/src/seed/data.ts`, `apps/web/src/platform/env.ts` (+ `env.test.ts`) — необязательные `STAND_OPERATOR_TOTP_SECRET`, `STAND_ADMIN_TOTP_SECRET` (base32, zod; при `APP_ENV=prod` — ошибка с именем переменной). Без переменных — прежние `OPERATOR_TOTP_SECRET`, `ADMIN_TOTP_SECRET` (e2e `totp.ts` и `seed.int.test.ts` не меняются).
- Create: `docs/deploy/paylink-memo.md` — пример вывода памятки для владельца (не шаблон).
- Modify: экран входа (`apps/web/src/app/(app)/login/…` — найти компонент, который показывает код) — когда код входа показывается на экране (`mayShowCode`, `apps/web/src/modules/identity/shown-code.ts`), строка «Это тестовый стенд: не вводите настоящие ИИН, IBAN и документы» из `ru` (если такой строки ещё нет); та же строка — в памятке.

**Interfaces:**
- Consumes: Task 3 — `standinit vars|postgres-cert`, `devcerts -ca-name -days`.
- Produces: образ `tools` — команды `install`, `init <домен>`, `cron`; цель `stand` образа web — `CMD` сида; `npm run stand:memo` печатает памятку: `APP_URL`, телефоны покупателя, мастера и оператора из сида, маршрут сделки (какой засеянный мастер откликается на заявку какого покупателя), «код входа — на экране», QR TOTP оператора в терминале (`qrcode`) по `otpauthUrl` с секретом из `STAND_OPERATOR_TOTP_SECRET` или константы.

- [ ] **Step 1: Тесты**
  - `memo.test.ts`: в памятке есть `APP_URL`, телефоны трёх ролей из сида, `otpauth://totp/` с секретом из переменной (и с константой без неё); нет «комиссия» и «эскроу»; название — из `brand.ts`.
  - `env.test.ts`: не base32 → ошибка с именем переменной; при `APP_ENV=prod` → ошибка.
  - сид-тест: с переменной оператор засевается с этим секретом.
- [ ] **Step 2:** реализация.
- [ ] **Step 3: Проверка образов** (каталоги проверки — в scratch вне репозитория, удалить после):
  - `docker build -f deploy/vps/tools.Dockerfile -t senim/tools:local .`; `docker run --rm -v <scratch>:/out senim/tools:local init stand.example.kz` → `stand.vars`, `certs/` (с `postgres.pem`), `nats/nats.conf`, `postgres/init/00-roles.sql`, `01-web.sql`; повторный `init` — отказ; `install` второй раз не меняет `stand.vars` (сравнить хэш).
  - `docker build -f apps/web/Dockerfile --target stand -t senim/web-stand:local .`, `--target migrate -t senim/web-migrate:local`.
  - `docker run --rm -v //var/run/docker.sock:/var/run/docker.sock anchore/grype senim/<имя>:local --fail-on critical` для `tools`, `web-stand`, `web-migrate`. Critical — остановиться и доложить (порог не ослаблять).
- [ ] **Step 4:** web `typecheck`, `lint`, точечные тесты, `go test ./tools/...`. Коммит `feat(deploy): образы tools и web-stand, памятка для PayLink`.

### Task 5: compose VPS, edge за Cloudflare, команда `senim`, дымовая проверка

**Files:**
- Create: `deploy/vps/compose.yaml`, `deploy/vps/envoy/edge.yaml`, `deploy/vps/senim` (POSIX sh, исполняемый), `deploy/vps/backup-entrypoint.sh`, `deploy/vps/postgres-entrypoint.sh`, `deploy/vps/smoke.sh`.
- Create: `apps/web/e2e-v2/vps-smoke.spec.ts` и `apps/web/playwright.vps-smoke.config.ts` (`baseURL` из `SMOKE_BASE_URL`, по умолчанию `https://127.0.0.1:8443`; `ignoreHTTPSErrors`; `clientCertificates` — клиентский сертификат «origin pull» из каталога проверки; без `webServer`; не входит в обычный `test:e2e` — в `playwright.v2.config.ts` добавить `vps-smoke.spec.ts` в `testIgnore` проектов `mobile` и `desktop` (у `setup` и `flows` — `testMatch`, их не трогать). Конфиг vps-smoke не импортирует `e2e-v2/web-server.ts` (тот требует `E2E_DATABASE_URL`); хелперы входа — `loginV2`, `readShownCode` из `e2e-v2/support.ts`).

**Interfaces:**
- Consumes: Task 4 — образы и команды `tools`, цель `stand`; файлы `<SENIM_DIR>` после `init`.
- Produces: `senim install|init <домен>|up|reseed|memo|backup|restore <набор>|logs [сервис]|down`; переменные — `SENIM_DIR` (умолч. `/opt/senim`), `SENIM_PULL` (умолч. `1`), `SENIM_HTTPS_BIND` (умолч. `0.0.0.0:443`), `SENIM_CONFIRM`; compose читает `<SENIM_DIR>/stand.vars` через `--env-file`; `senim` **не** исполняет `stand.vars` оболочкой (в `CRON_SCHEDULE` есть `*`) — нужные значения (`SENIM_DOMAIN`, `SENIM_TAG`, `SENIM_IMAGE_PREFIX`) читает `sed -n 's/^KEY=//p'`, переменная окружения перекрывает файл; запуск — от root (иначе ошибка «запустите через sudo»), кроме `uname -s` = `MINGW*`/`MSYS*`/`CYGWIN*` (Docker Desktop на Windows: права bind-mount не применяются); все `docker run -v` в `senim` и `smoke.sh` — с `MSYS_NO_PATHCONV=1`; образы `${SENIM_IMAGE_PREFIX}/<имя>:${SENIM_TAG}`.
- Контракт `smoke.sh` (его вызывает CI, Task 6): запуск от root — `sudo -E env "PATH=$PATH" PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers SMOKE_BUILD=0 deploy/vps/smoke.sh` (`sudo` заменяет `PATH` на `secure_path`, Node из `setup-node` иначе не найдётся; браузер ставится в тот же `PLAYWRIGHT_BROWSERS_PATH`); на Windows (Git Bash) — без `sudo`, как `senim`; `SMOKE_BUILD=1` (умолч.) — собрать пять образов `senim/<имя>:local` с меткой `org.opencontainers.image.revision=local`, `SMOKE_BUILD=0` — взять готовые с этими именами; нужен Node и `npx playwright` (браузер chromium) из `apps/web`; код выхода 0 — всё прошло, иначе 1 с именем проверки; всегда `down -v` и чистка каталога проверки (через `docker run --rm -v <dir>:/x alpine rm -rf /x/*` — файлы принадлежат root).

Устройство (спека 5.2–5.6; здесь — то, что не выводится из неё):
- Postgres: `postgres-entrypoint.sh` копирует `certs/postgres*.pem` во внутренний путь, `chown postgres`, `chmod 600`, затем штатный entrypoint с `-c ssl=on -c ssl_cert_file=… -c ssl_key_file=…`; init-скрипты — `<SENIM_DIR>/postgres/init`.
- `identity-migrate`, `identity` и разовые запуски identity: DSN `…?sslmode=verify-full&sslrootcert=/certs/ca.pem`, `ca.pem` смонтирован во все (читается уже при разборе DSN); одна реплика; mesh healthcheck — `identity 1`. Остальное — как `deploy/compose/compose.yaml`, но `APP_ENV: staging`.
- web: окружение — якорь `x-web-env` (спека 5.3, включая `FEATURE_SUBMERCHANT_REGISTRY=true`); `stand` — тот же якорь + `STAND_*_TOTP_SECRET`, `profiles: [seed]`, `restart: "no"`, `mem_limit: 512m`.
- edge: `${SENIM_HTTPS_BIND}:443`; TLS — `tls/origin.pem`, `tls/origin-key.pem`; `require_client_certificate: true`, `trusted_ca` — `tls/origin-pull-ca.pem`; HSTS от web **не** снимается; `x-forwarded-for` для web — ровно одно значение: `CF-Connecting-IP`, без него — адрес соединения; клиентский XFF не проходит. Предпочтительно: `original_ip_detection_extensions` → `custom_header` `cf-connecting-ip` с `use_remote_address: true` и снятием клиентского XFF; проверить по документации Envoy (Context7), что upstream получает одно значение; если нет — Lua-фильтр. Healthcheck edge — `/ready` админки Envoy (адрес админки только внутри контейнера).
- `cron`: образ `tools`, команда `cron`, `TZ=Asia/Almaty`, `CRON_SECRET` и `CRON_SCHEDULE` — из `stand.vars`. Задание: `wget -S -O /dev/null --header "Authorization: Bearer <секрет>" http://web:3000/api/cron/run`, код и время — в stdout.
- `backup`: `postgres:17-alpine`, `backup-entrypoint.sh` пишет crontab (`0 3 * * *`, `TZ=Asia/Almaty`) с подставленными паролями (`600`) и `crond -f`; набор `backups/<ГГГГ-ММ-ДД-ЧЧММ>/` (`700`, файлы `600`) = `web.dump`, `identity.dump` (`pg_dump -Fc`), `storage.tar.gz`, `manifest` (время; для каждого образа стенда — ревизия `sha-<7>` из метки `org.opencontainers.image.revision` (первые 7 символов) и `Id` — пишет `senim backup`; ночной набор из контейнера `backup` — время и `SENIM_TAG`); хранит 7.
- `senim up`: если том Postgres уже есть — `up -d --wait postgres`, затем `senim backup`, и печать «откат: `SENIM_TAG=sha-<7>`» из манифеста; `pull` (если `SENIM_PULL=1`); права `tls/` (`root:101`, `0640`) и проверка наличия трёх файлов `tls/`; `up -d --wait` основных сервисов; `run --rm stand` (сид `--if-empty`); healthcheck контейнеров (web — `/api/v2/healthz`, edge — `/ready`), затем внешний `https://${SENIM_DOMAIN}/api/v2/healthz` — только предупреждение (DNS может быть ещё не настроен); печать `https://${SENIM_DOMAIN}`; чистка: `docker image prune -f --filter dangling=true` и удаление образов `${SENIM_IMAGE_PREFIX}/*`, чей `Id` не совпадает ни с текущим, ни с записанным в манифесте последнего набора.
- `senim restore <набор>`: останавливает web, identity, cron; `pg_restore --clean --if-exists` обеих баз; распаковывает `storage`; поднимает.
- `senim reseed`: просит ввести домен (или `SENIM_CONFIRM`), иначе отказ; запускает сид без `--if-empty`.
- Все долгоживущие сервисы — `restart: unless-stopped`. `mem_limit`: Postgres 768m, NATS 128m, identity 128m, mesh 128m, web 1g, edge 128m, cron 32m, backup 256m, stand 480m (сумма 3072 MiB); разовые миграции — 384m каждая, идут до старта web и `stand`.

- [ ] **Step 1: `smoke.sh`** — собирает пять образов с тегом `local` (или берёт готовые, флаг), каталог — scratch вне репозитория, `SENIM_PULL=0`, `SENIM_HTTPS_BIND=127.0.0.1:8443`, `SENIM_TAG=local`, `SENIM_IMAGE_PREFIX=senim`; сам выпускает самоподписанные «Origin CA» и «origin-pull CA» с клиентским сертификатом в `tls/`. Проверки:
  - `install` → `init stand.local` → `up` → `GET https://127.0.0.1:8443/` (клиентский сертификат, `Host: stand.local`) — 200; без клиентского сертификата — TLS отклонён.
  - `robots.txt` — `Disallow: /`; ответ содержит `Strict-Transport-Security`.
  - Пользовательские шаги — `npx playwright test -c playwright.vps-smoke.config.ts` (`vps-smoke.spec.ts`, хелперы входа `e2e-v2`): вход по коду засеянного покупателя; черновик заявки с заголовками `CF-Connecting-IP: 203.0.113.7` + `X-Forwarded-For: 1.2.3.4` → `ip` события `request.created` = `203.0.113.7` (`docker compose exec postgres psql … "SELECT ip FROM \"AuditEvent\" WHERE action='request.created' ORDER BY \"createdAt\" DESC LIMIT 1"`); только `X-Forwarded-For: 1.2.3.4` → не `1.2.3.4`. Сценарий запускается несколько раз с разным параметром шага (вход/заявка, проверка заявки после `restore`), `smoke.sh` передаёт его переменной.
  - `install` ещё раз — хэш `stand.vars` прежний; `up` ещё раз — заявка на месте, сид не пересеял.
  - Пересоздать `cron` с `CRON_SCHEDULE='* * * * *'` → в `logs cron` за ≤ 70 с — `200`.
  - `backup` → набор появился, в `manifest` ревизия `local` каждого образа; создать вторую заявку (Playwright); `restore` набора → вторая заявка исчезла, первая на месте (проверка в базе), сайт отвечает.
  - `date` в контейнерах `cron` и `backup` показывает `+05` (если в `postgres:17-alpine` нет зон — `apk add tzdata` в `backup-entrypoint.sh` не годится без сети: тогда образ `backup` собирается из `postgres:17-alpine` + `tzdata` в `tools.Dockerfile`-подобном файле; выбрать по факту и записать в отчёт).
  - `reseed` без подтверждения — отказ.
  - В конце — `down -v`, scratch удалить. Скрипт пригоден и для CI (Linux, без интерактива).
- [ ] **Step 2:** реализация до зелёного `smoke.sh` на машине разработчика (Docker Desktop). Если что-то упирается только в особенности Windows (права bind-mount), записать в отчёт; авторитет — прогон на Linux в CI (Task 6).
- [ ] **Step 3:** Коммит `feat(deploy): compose стенда на VPS — TLS за Cloudflare, задачи, копии, команда senim`.

### Task 6: CI — публикация в GHCR и дымовая проверка VPS-варианта

**Files:**
- Modify: `.github/workflows/v2.yml`

**Interfaces:**
- Consumes: цели и файлы Tasks 4–5 (`deploy/vps/tools.Dockerfile`, `apps/web/Dockerfile` targets `migrate`, `stand`, `deploy/vps/smoke.sh`).
- Produces: `ghcr.io/cemeteryplaya/senim-platform/{identity,web,web-migrate,web-stand,tools}:sha-<7>` и `:main`.

- [ ] **Step 1:** матрица `images` — добавить `web-migrate`, `web-stand`, `tools`; `platforms: linux/amd64`; SBOM и скан — для всех. При `push` в `main` после скана — сборка с `labels: org.opencontainers.image.revision=${{ github.sha }}`; `docker tag` загруженного и просканированного образа в `ghcr.io/cemeteryplaya/senim-platform/<имя>:sha-<7>` и `docker push` (без повторной сборки); дайджест — в лог шага; у задачи `permissions: { contents: read, packages: write }`; `docker/login-action` с `GITHUB_TOKEN`.
- [ ] **Step 2:** задача `vps-smoke` (`needs: images` — тёплый кэш): собирает пять образов из кэша `gha` с `load: true` в `senim/<имя>:local`; `setup-node`, `npm ci` в `apps/web`, `npx playwright install --with-deps chromium`; `npx playwright install --with-deps chromium` с `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`; запуск `smoke.sh` — ровно строкой из контракта Task 5 Interfaces. Сам `smoke.sh` появится на этапе 3 — до этого задача ссылается на него по контракту.
- [ ] **Step 3:** задача `publish`: `needs: [proto, go, web, images, smoke, vps-smoke]`, только `push` в `main`; для каждого образа `docker buildx imagetools create -t …:main …:sha-<7>` (тот же дайджест, без пересборки); логин в GHCR и `packages: write` — у этой задачи.
- [ ] **Step 4:** задача `ghcr-cleanup` после `publish`: на пакет оставить 10 последних версий с тегом `sha-*`, версию с `main` не трогать. Инструмент и права — по документации (`actions/delete-package-versions` через Context7; если не умеет по тегам — `gh api` по документации REST, без выдуманных эндпоинтов). Ошибка чистки не роняет workflow (`continue-on-error`), но видна.
- [ ] **Step 5:** общие `permissions` workflow — `contents: read`; комментарий «деплоя нет» поправить: «публикация образов есть, деплоя нет». `actionlint` (`docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:latest`) — без ошибок. Коммит `ci: образы стенда в GHCR после всех проверок и дымовой проверки VPS`.

### Task 7: инструкция для владельца и документы

**Files:**
- Create: `docs/deploy/vps.md`
- Modify: `docs/prod-readiness.md` (показ PayLink — стенд на VPS; JetStream `MaxAge` — в список до prod), `docs/PROGRESS.md`, `CLAUDE.md` корня — `deploy/vps/` в схеме каталогов.

- [ ] **Step 1:** `docs/deploy/vps.md` — по шагам, для человека без опыта Docker, команды — ровно те, что делает `deploy/vps/senim` (сверить с файлом):
  1. VPS: x86-64, 2 vCPU, 4 ГБ, 40 ГБ, Ubuntu 24.04 LTS, IPv4. Docker — ссылка на официальную установку.
  2. SSH и межсетевой экран: `ufw` — только SSH (и пояснение: порт 443 Docker публикует мимо ufw; защита origin — Authenticated Origin Pulls).
  3. Cloudflare: домен, A-запись с прокси; Origin Server → Create Certificate → `tls/origin.pem`, `tls/origin-key.pem`; Full (strict); Always Use HTTPS; Authenticated Origin Pulls (зональный) и CA для origin pull → `tls/origin-pull-ca.pem` (ссылка на страницу документации Cloudflare); выключить Email Address Obfuscation и Rocket Loader; рекомендованное правило частоты на вход и загрузку; предупреждение про HSTS `includeSubDomains`.
  4. GHCR: токен (classic) только с `read:packages`, срок, замена; `docker login ghcr.io`.
  5. `docker run --rm -v /opt/senim:/out ghcr.io/cemeteryplaya/senim-platform/tools:main install`, затем `senim init <домен>`, сохранить `stand.vars` и `certs/ca-key.pem` вне VPS, `senim up`, `senim memo` — памятку отправить PayLink.
  6. Обновление: `senim up`; откат: прежний тег + `senim restore` набора перед обновлением; пересев: `senim reseed`; копии: где, как восстановить; свободное место (`df -h`), чистка образов; срок сертификатов стенда (5 лет).
  7. Что на стенде не боевое: моки входа, подписи, оплаты; данные фиктивные; `robots.txt` закрыт; открытая регистрация.
- [ ] **Step 2:** ссылки в `prod-readiness.md`, `PROGRESS.md`, `CLAUDE.md`. Коммит `docs: инструкция стенда на VPS и памятка PayLink`.

---

## Этапы и проверки (схема владельца: 2 исполнителя на этап → независимая оценка ≥ 8/10)

| Этап | Исполнитель A | Исполнитель B | Параллельно | Проверка группы |
|---|---|---|---|---|
| 1 | Task 1 (proto, identity, gen) | Task 3 (`tools/standinit`, `devcerts`, `.gitignore`) | да, файлы не пересекаются | `go vet ./...`, golangci-lint, `buf lint`, `go test ./...`, web typecheck |
| 2 | Task 2 (web: реестр, подделка, nav, флаг) | Task 6 (`.github/workflows/v2.yml`; имена из Interfaces) | да | `npm --prefix apps/web run check` (тестовая база), e2e оператора, actionlint |
| 3 | Task 4 (образы `tools`, `web-stand`, памятка) | Task 5 (compose, edge, `senim`, smoke) | нет: B после A | `smoke.sh` целиком, `down -v`, scratch удалить |
| 4 | Task 7 (инструкция) | — | — | финальное ревью всей ветки |

Порты и контейнеры после проверок — закрыть.
