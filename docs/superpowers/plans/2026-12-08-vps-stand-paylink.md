# Стенд на VPS для показа PayLink и реестр субмерчантов — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Владелец поднимает открытый стенд `staging` на VPS (только Docker) из образов GHCR по `https://<домен>` за Cloudflare, а оператор выгружает «Реестр субмерчантов» в формате PayLink.

**Architecture:** CI публикует образы `identity`, `web`, `web-migrate`, `web-stand` (сид и памятка) и `tools` (генерация секретов, сертификатов, конфигов и комплект файлов VPS) в GHCR. На VPS: `docker run … tools install` раскладывает комплект в `/opt/senim`, `senim init <домен>` один раз генерирует секреты, `senim up` тянет образы и поднимает compose-стенд с TLS на edge (сертификат Cloudflare Origin CA). Реестр: новая цель раскрытия в identity с проверкой прав в самом identity, выгрузка xlsx — маршрут оператора в web.

**Tech Stack:** Go 1.x (connect-go, pgx, sqlc, buf), Next.js 16 / TypeScript / Prisma 7, Envoy v1.39.6, Postgres 17, NATS 2, Docker Compose, GitHub Actions + GHCR.

**Spec:** `docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md`

## Global Constraints

- Стенд: `APP_ENV=staging`, `STAND_OPEN=true`, без `STAND_ACCESS_PASSWORD`; `SMS_PROVIDER=mock`, `SIGNATURE_PROVIDER=mock`, `PAYMENT_PROVIDER=mock`; identity — `IDENTITY_OTP_PROVIDER=mock`, `IDENTITY_EMAIL_PROVIDER=mock`. Проверки `APP_ENV=prod` не ослаблять ни на строку.
- `staging` у Go-сервисов строгий (`pkg/config`, `strict()`): DSN Postgres — `sslmode=verify-full` (нужен TLS у Postgres), секреты — base64 нужной длины и попарно различные, OTLP — пусто или `https://`. Это не обходится, а выполняется.
- Образы — только `linux/amd64`. Публикация в GHCR — только при push в `main` после зелёных `proto`, `go`, `web`, `images`, `smoke`; на pull request — нет. Теги `sha-<7>` и `main`; хранится 10 последних `sha-*` на образ.
- На VPS наружу — только `443` (edge). Postgres, NATS, mesh не публикуются.
- Секреты стенда — только в `/opt/senim/stand.vars` (права `600`) на VPS; в git — `deploy/vps/stand.vars.example` без значений. Dev-значения из `deploy/compose/dev.vars` и `deploy/compose/postgres/init/*.sql` на VPS не используются.
- Хуки: никаких путей и команд с «точка + env»; файлы переменных — `*.vars`.
- Реестр: 13 колонок шаблона `docs/paylink-requirements/Реестр_субмерчантов_PayLink.xlsx`, лист `Субмерчанты ` (точное имя — из шаблона, с пробелом в конце, если он там есть); ТОО → «ТОО», ИП и самозанятый → «ИП»; «Лицензируемая категория» — «Нет»; ОКЭД, Банк, БИК — пусто; только мастера с одобренным профилем и одобренным KYC.
- Открытые ИИН/БИН/IBAN/телефон/e-mail — только в файле xlsx, никогда на экране и в логах; раскрытие — только оператором с пройденной 2FA, проверяет identity.
- Тексты интерфейса — только из `ru`; компоненты — только из `@/kit`; доступность по DoD; без `any`, без `console.log` / `fmt.Println`.
- DoD: Go — `go vet ./...`, `go tool golangci-lint run ./...`, `go tool buf lint`, `go test ./...` (без `-race` локально); web — `npm --prefix apps/web run typecheck`, `lint`, `test`. Тестовые базы — только `senim_v2web_*` на 5442; не трогать `senim`, `senim_test`, `senim_e2e`; не запускать `npm run db:up`.
- Порты: не занимать 3000, 3100, 5440, 5442 своими серверами; локальная проверка VPS-compose — на `127.0.0.1:8443`, после проверки — `down -v`.
- Коммиты: Conventional Commits по-русски, тело «почему / что / как проверено», последняя строка `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Без пуша.
- Агент не деплоит и не логинится в GHCR; `docker run` локальных образов для проверки — можно.

## Review Focus

1. Повторный `senim init` поверх существующего `/opt/senim` — отказ без единой перезаписи (иначе новые ключи ПДн делают данные нечитаемыми). Тест — Task 3.
2. Повторный `senim up` после обновления образов — данные стенда не пересеваются (сид только при пустой базе web). Тест — Task 5 (дымовая проверка: второй `up` сохраняет созданную заявку).
3. Запрос с подделанным `X-Forwarded-For` и `CF-Connecting-IP` — web видит адрес из `CF-Connecting-IP`, переданный edge, а не из клиентского `X-Forwarded-For`. Тест — Task 5.
4. Мастер, у которого нет IBAN или ИИН директора, — строка в реестре есть, пустые ячейки, экран показывает «не хватает». Тест — Task 2.
5. Больше 50 одобренных мастеров (лимит `maxRevealUsers = 50` в identity) — выгрузка раскрывает пачками и отдаёт все строки. Тест — Task 2.

---

### Task 1: identity — цель раскрытия «реестр субмерчантов» с проверкой прав в identity

**Files:**
- Modify: `proto/senim/identity/v1/identity.proto` (`enum RevealPurpose`, `message PartyDetails`)
- Modify: `services/identity/internal/reveal.go`, `services/identity/internal/reveal_test.go`
- Regenerate: `gen/go/...`, `apps/web/src/gen/senim/identity/v1/identity_pb.ts` (тем же способом, что в репозитории: `go tool buf generate` и скрипт web, если он есть — проверить `package.json` и `buf.gen.yaml`)

**Interfaces:**
- Produces: `REVEAL_PURPOSE_SUBMERCHANT_REGISTRY = 4`; `PartyDetails.phone = 10`, `PartyDetails.email = 11` (заполняются только для этой цели; для остальных целей — пусто). Коды ошибок: `reveal_actor_required` (`PermissionDenied`, нет `actor_session_token`), `forbidden`-код, уже принятый в identity для чужой роли (найти существующий, не плодить новый), существующий `mfaRequired()`.

- [ ] **Step 1: Тесты в `reveal_test.go` (реальная БД, как остальные тесты пакета)**
  - `TestRevealRegistryOperatorWithMfa`: оператор с пройденной 2FA раскрывает мастера (ТОО) → `bin_iin`, `signer_iin`, `payout_iban`, `phone` (номер пользователя из `users.phone`), `email` (`persons.email`, если подтверждён) непустые; в журнале `pii.revealed` с `purpose = "submerchant_registry"` и полями `phone`, `email` в `Fields`.
  - `TestRevealRegistryRequiresActor`: без токена → `PermissionDenied`, код `reveal_actor_required`, записи в журнале нет.
  - `TestRevealRegistryOperatorWithoutMfa`: оператор без 2FA → код `mfaRequired()`.
  - `TestRevealRegistryRejectsNonStaff`: мастер и покупатель → `PermissionDenied`; журнала нет.
  - `TestRevealRegistryAdmin`: админ с 2FA → разрешено.
  - `TestRevealContractHasNoContacts`: цель `CONTRACT` → `phone` и `email` пусты (контакты не утекают в другие цели).
- [ ] **Step 2:** `go test ./services/identity/...` — новые тесты падают.
- [ ] **Step 3:** proto + генерация; в `RevealPartyDetails`: для `SUBMERCHANT_REGISTRY` токен обязателен, активная роль — `OPERATOR` или `ADMIN`, 2FA пройдена; контакты добавляются в `PartyDetails` только для этой цели; `revealedFields` включает их имена. Имя цели для журнала — `submerchant_registry` в `revealPurposeName`.
- [ ] **Step 4:** `go test ./services/identity/...`, `go tool buf lint`, `go tool golangci-lint run ./...`, `go vet ./...` — зелёные; `buf breaking` против `main` — без нарушений (добавление значения enum и полей).
- [ ] **Step 5:** Коммит `feat(identity): цель раскрытия для реестра субмерчантов — только оператор с 2FA`.

### Task 2: web — реестр субмерчантов у оператора

**Files:**
- Create: `apps/web/src/modules/operator/submerchants.ts` (+ `submerchants.test.ts`, `submerchants.int.test.ts`) — или в модуле, где лежит `buildCsv`, по его образцу; экспорт — через `index.ts` модуля.
- Modify: `apps/web/src/modules/identity/reveal.ts` — `revealForRegistry`.
- Create: `apps/web/src/app/(app)/operator/submerchants/page.tsx`, `apps/web/src/app/(app)/operator/submerchants/xlsx/route.ts`
- Modify: главная оператора (`apps/web/src/app/(app)/operator/page.tsx` или навигация оператора) — пункт «Реестр субмерчантов».
- Create/Modify: тексты в `ru` (зона оператора).
- Dependency: `write-excel-file` (MIT; серверный вход `write-excel-file/node`). Перед использованием — API через Context7; `npm audit` без critical.

**Interfaces:**
- Consumes: Task 1 — `RevealPurpose.SUBMERCHANT_REGISTRY`, `PartyDetails.phone`, `.email`.
- Produces:
  - `revealForRegistry(actor: CurrentUser, userIds: string[]): Promise<PartyDetails[]>` в `modules/identity/reveal.ts` — пачками по 50, `referenceId = "submerchants:" + <ISO-время выгрузки>`; `PartyDetails` расширяется полями `phone: string | null`, `email: string | null`.
  - `type SubmerchantRow = { legalName: string; legalForm: "ТОО" | "ИП"; binIin: string | null; directorName: string | null; directorIin: string | null; phone: string | null; email: string | null; iban: string | null }` и `SUBMERCHANT_COLUMNS` (13 заголовков ровно как в шаблоне).
  - `listSubmerchants(): Promise<{ executorId: string; legalName: string; legalForm: "ТОО" | "ИП"; binIinLast4: string; ibanLast4: string | null; missing: ("iban" | "directorIin" | "email")[] }[]>` — для экрана, без открытых значений.
  - `buildSubmerchantsXlsx(actor: CurrentUser): Promise<{ file: Buffer; rows: number }>` — раскрывает и строит файл; аудит web `operator.submerchants.exported` с `{ rows }` (через `recordAudit` модуля аудита).

- [ ] **Step 1: Модульные тесты (`submerchants.test.ts`)**
  - `toRow`: ТОО → `legalForm "ТОО"`, `binIin` — БИН, `directorIin` — `signerIin`; ИП → «ИП», `directorIin` — `binIin` (ИИН владельца); самозанятый (`SELF_EMPLOYED` или как называется в `LegalForm`) → «ИП», `directorIin` — `binIin`.
  - Строка xlsx: 13 значений по порядку колонок; «Лицензируемая категория» = «Нет»; ОКЭД, Банк, БИК — пустые; № — с 1.
  - Нет IBAN → ячейка пустая, `missing` содержит `"iban"`.
- [ ] **Step 2: Интеграционный тест (`submerchants.int.test.ts`, `senim_v2web_test`, identity — тем же способом, что остальные `*.int.test.ts` модуля)**
  - Только одобренные мастера (профиль `APPROVED` и KYC одобрен) попадают в выгрузку; `PENDING`/`REJECTED` — нет.
  - 51 одобренный мастер → 51 строка (раскрытие пачками, Review Focus 5).
  - Мастер и покупатель → `FORBIDDEN`; оператор без 2FA → ошибка 2FA.
  - После выгрузки — событие аудита `operator.submerchants.exported` с числом строк.
- [ ] **Step 3:** тесты падают; реализация. Маршрут `GET /operator/submerchants/xlsx` — по образцу `operator/report/csv/route.ts`: `requireUser("OPERATOR")` первой строкой; ответ `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="senim-submerchants-<YYYY-MM-DD по Asia/Almaty>.xlsx"`, `Cache-Control: no-store`. Экран: заголовок, пояснение, что ОКЭД, банк и БИК дописываются перед отправкой в PayLink; список (наименование, форма, `…1234` ИИН/БИН, `…5678` IBAN, «не хватает: …»); одно главное действие — «Скачать реестр (xlsx)»; пустой список — обучающий пустой экран; «Назад» — на главную оператора.
- [ ] **Step 4:** проверка файла: тест читает построенный xlsx (распаковка zip, `xl/worksheets/sheet1.xml` / `xl/workbook.xml`) и сверяет имя листа и заголовки с шаблоном PayLink (заголовки шаблона — константы теста, выписанные из файла один раз).
- [ ] **Step 5:** `npm --prefix apps/web run typecheck`, `lint`, точечные тесты зелёные. Коммит `feat(web): реестр субмерчантов PayLink у оператора`.

### Task 3: `tools/standinit` — секреты, Postgres-скрипты и сертификат Postgres для стенда

**Files:**
- Create: `tools/standinit/main.go`, `tools/standinit/main_test.go`
- Create: `deploy/vps/stand.vars.example` (ключи без значений, с комментариями)
- Modify (если нужно): `tools/services/services_test.go` — сверка, что `stand.vars.example` содержит переменные всех сервисов из `tools/services`.

**Interfaces:**
- Produces: бинарник `standinit -domain <домен> -out <каталог>`; пишет в `<каталог>`: `stand.vars` (`0600`), `postgres/init/00-roles.sql` (вызовом логики `dbinit` — бинарник `dbinit -vars <stand.vars> -out …`, standinit его не дублирует), `postgres/init/01-web.sql` (роль `web` с паролем `WEB_DB_PASSWORD`), `certs/postgres.pem`, `certs/postgres-key.pem` (SAN `postgres`, от CA стенда из `certs/ca.pem` + `ca-key.pem`, выпущенных `devcerts -out <каталог>/certs`). Порядок вызовов — в `init.sh` образа (Task 4).
- Ключи `stand.vars`: все ключи `deploy/compose/dev.vars` (пароли баз и NATS всех `services.Go`, `POSTGRES_PASSWORD`, `WEB_DB_PASSWORD`, `WEB_PII_ENCRYPTION_KEY`, `WEB_PII_HASH_KEY`, `WEB_FILE_URL_SECRET`, `WEB_CRON_SECRET`, `IDENTITY_OTP_HMAC_KEY`, `IDENTITY_TOKEN_SIGNING_KEY`, `IDENTITY_TOKEN_KID`, `IDENTITY_PII_KEKS`, `IDENTITY_PII_KEK_CURRENT`, `IDENTITY_PII_INDEX_KEY`, лимиты identity — значения как в dev.vars, это не секреты), кроме `MINIO_*` и `OTEL_EXPORTER_OTLP_ENDPOINT` (пусто); плюс `SENIM_DOMAIN`, `SENIM_TAG=main`, `SENIM_IMAGE_PREFIX=ghcr.io/cemeteryplaya/senim-platform`, `STAND_OPERATOR_TOTP_SECRET`, `STAND_ADMIN_TOTP_SECRET` (base32 без «=», 20 случайных байт).

- [ ] **Step 1: Тесты**
  - `TestGenerateSecretsDistinctAndLongEnough`: каждый base64-секрет декодируется и не короче требований identity/web (32 байта; длины сверить с `services/identity/internal/config.go` и `apps/web/src/platform/env.ts`); все секреты попарно различны; два запуска дают разные значения.
  - `TestRefusesExistingDir`: `stand.vars` уже есть → ошибка, файл не изменён (байт в байт), новые файлы не созданы (Review Focus 1).
  - `TestWebInitPasswordMatches`: `01-web.sql` содержит `CREATE ROLE web LOGIN PASSWORD '<WEB_DB_PASSWORD>' ` (как проверяет `tools/dbinit/main_test.go` для dev).
  - `TestPostgresCertSAN`: сертификат проверяется цепочкой `ca.pem` для имени `postgres`.
  - `TestDomainValidated`: пустой домен, домен со схемой или путём → ошибка.
- [ ] **Step 2:** тесты падают; реализация (случайность — `crypto/rand`; выпуск сертификата — `pkg/tlsx`, как `devcerts`).
- [ ] **Step 3:** `go test ./tools/...`, линтеры — зелёные. Коммит `feat(tools): standinit — секреты и TLS Postgres для стенда на VPS`.

### Task 4: образы `tools` и `web-stand`, памятка PayLink

**Files:**
- Create: `deploy/vps/tools.Dockerfile` (сборка Go-бинарников `devcerts`, `natsconf`, `dbinit`, `standinit`; финальный образ `alpine` — в нём есть `sh`, `crond`, `wget`; комплект файлов VPS в `/bundle`)
- Create: `deploy/vps/init.sh` (внутри образа: `standinit` → `devcerts` → `dbinit` → `natsconf`, все в `/out`), `deploy/vps/install.sh` (внутри образа: копирует `/bundle` в `/out`, не трогая `stand.vars`, `certs/`, `tls/`, `backups/`)
- Modify: `apps/web/Dockerfile` — цель `stand`: `FROM deps`, `COPY apps/web/ ./`, `USER node`, `CMD` — сид `--if-empty`; том хранилища — `/app/storage`.
- Create: `apps/web/scripts/stand-memo.ts` (+ тест), npm-скрипт `stand:memo`.
- Modify: `apps/web/src/seed/data.ts` и `apps/web/src/platform/env.ts` — необязательные `STAND_OPERATOR_TOTP_SECRET`, `STAND_ADMIN_TOTP_SECRET` (base32, проверка zod; при `APP_ENV=prod` запрещены, как сид); сид и e2e без них работают на прежних константах.
- Create: `docs/deploy/paylink-memo.md` — текст памятки (шаблон, который печатает `stand-memo`).

**Interfaces:**
- Consumes: Task 3 — `standinit`.
- Produces: образ `tools` с командами `install`, `init <домен>`, `cron` (`crond -f`); цель `stand` образа web: `CMD` сида, `npm run stand:memo` печатает памятку. `stand-memo` берёт из сида: адрес (`APP_URL`), по одному покупателю и мастеру с телефонами (из `apps/web/src/seed/data.ts`), оператора (телефон и QR TOTP — `qrcode` в терминал, `otpauth://totp/<бренд>:<телефон>?secret=…&issuer=<бренд>`), строку «код входа показывается на экране».

- [ ] **Step 1: Тесты**
  - `stand-memo.test.ts`: в памятке есть `APP_URL`, телефоны покупателя, мастера и оператора из данных сида, ссылка `otpauth://totp/` с секретом из `STAND_OPERATOR_TOTP_SECRET` (или константы); нет слов «комиссия» и «эскроу»; название продукта — из `brand.ts`.
  - `env.test.ts`: `STAND_OPERATOR_TOTP_SECRET` не base32 → ошибка с именем переменной; при `APP_ENV=prod` → ошибка.
  - сид-тест (существующий набор): с переменной оператор засевается с этим секретом (если в наборе есть проверка секрета — расширить её).
- [ ] **Step 2:** реализация; локально: `docker build -f deploy/vps/tools.Dockerfile -t senim/tools:local .`, `docker run --rm -v <scratch>:/out senim/tools:local init stand.example.kz` → в `<scratch>` есть `stand.vars`, `certs/`, `nats/nats.conf`, `postgres/init/00-roles.sql`, `01-web.sql`; повторный `init` — отказ. `docker build -f apps/web/Dockerfile --target stand .` — собирается. Каталоги scratch удалить после проверки.
- [ ] **Step 3:** web typecheck, lint, точечные тесты, `go test ./tools/...`. Коммит `feat(deploy): образы tools и web-stand, памятка для PayLink`.

### Task 5: compose VPS, edge с TLS за Cloudflare, команда `senim`, дымовая проверка

**Files:**
- Create: `deploy/vps/compose.yaml`, `deploy/vps/envoy/edge.yaml`, `deploy/vps/senim` (POSIX sh, исполняемый), `deploy/vps/smoke.sh`
- Reuse без копии в git: `deploy/compose/envoy/mesh.yaml`, `deploy/compose/envoy/healthcheck.sh` — попадают в `/bundle` образа `tools` при сборке (`COPY`), чтобы mesh стенда и dev не расходились.

**Interfaces:**
- Consumes: Task 4 — образы `tools`, `web-stand`; файлы `/opt/senim` после `init`.
- Produces: команды `senim install|init <домен>|up|reseed|memo|backup|restore <файл>|logs [сервис]|down`; переменные compose из `/opt/senim/stand.vars` (`--env-file`); образы `${SENIM_IMAGE_PREFIX}/<имя>:${SENIM_TAG}`.

Устройство (решения, которые не выводятся из спеки):
- Postgres: `ssl=on`, сертификат и ключ из `certs/postgres*.pem` (ключ — владелец uid 999 и `0600`; `init.sh` выставляет это при генерации), init-скрипты — `/opt/senim/postgres/init`. identity: DSN `…?sslmode=verify-full&sslrootcert=/certs/ca.pem`. web: `sslmode=disable` (внутренняя сеть, web TLS базы не требует).
- identity — одна реплика (`replicas: 1`; mesh healthcheck — `identity 1`), остальные переменные — как в `deploy/compose/compose.yaml`, но `APP_ENV: staging`.
- web: `APP_ENV=staging`, `STAND_OPEN=true`, `APP_URL=https://${SENIM_DOMAIN}`, `TRUST_PROXY=true`, моки из Global Constraints, `STORAGE_PROVIDER=local` с томом `storage` на `/app/storage`, `MESH_*` как в dev.
- `stand` (сид) — сервис с `profiles: [seed]`, `restart: "no"`, тот же том `storage`, `MESH_*` и сертификат web; `senim up` запускает его после здоровых `web` и `mesh`.
- edge: слушает `0.0.0.0:443` (на хосте `443:443`), TLS — `/opt/senim/tls/origin.pem`, `origin-key.pem`; HSTS от web **не** снимается; `x-forwarded-for` перед web перезаписывается значением `CF-Connecting-IP` (Envoy: `request_headers_to_add` с `OVERWRITE_IF_EXISTS_OR_ADD`, `use_remote_address: false` — сверить с документацией Envoy через Context7); без `CF-Connecting-IP` — адрес соединения.
- `cron`: образ `tools`, `crond -f`, задание `0 2 * * *` — `wget` на `http://web:3000/api/cron/run` с `Authorization: Bearer ${WEB_CRON_SECRET}`, ответ — в лог.
- `backup`: образ `postgres:17`, задание `0 3 * * *` — `pg_dump -Fc` баз `web` и `identity` и `tar` тома `storage` в `/opt/senim/backups/<дата>/`, хранить 7 последних; `senim backup` — то же сразу; `senim restore <каталог>` — останавливает web и identity, `pg_restore --clean`, возвращает файлы, поднимает.
- Лимиты памяти (`mem_limit`) так, чтобы сумма ≤ 3 ГБ: Postgres 768m, NATS 128m, identity 128m, mesh 128m, web 1g, edge 128m, cron 32m, backup 256m.
- `senim up`: `docker compose pull` → `up -d --wait` основных сервисов → сид с флагом `--if-empty` (`prisma db seed -- --if-empty`: непустую базу не трогает) → проверка `https://127.0.0.1/api/v2/healthz` (`--resolve`/`-k` не нужен: проверка изнутри сети — `wget` из контейнера `cron` на `http://web:3000/api/v2/healthz`) → печать `https://${SENIM_DOMAIN}`.

- [ ] **Step 1: `smoke.sh` — дымовая проверка на машине разработчика** (самоподписанный сертификат вместо Origin CA, порт хоста `127.0.0.1:8443`, локальные образы с тегом `local`, каталог — scratch):
  - `install` → `init stand.local` → `up` → `GET https://127.0.0.1:8443/` (с `-k` и `Host: stand.local`) — 200.
  - Вход по коду с экрана: `POST` запроса кода для засеянного покупателя проходит (код в ответе стенда), `robots.txt` — `Disallow: /`.
  - Запрос с `X-Forwarded-For: 1.2.3.4` и `CF-Connecting-IP: 203.0.113.7` → в журнале входа web/identity адрес `203.0.113.7` (Review Focus 3).
  - Ответ содержит `Strict-Transport-Security`.
  - Создать заявку засеянным покупателем, `up` ещё раз → заявка на месте, сид не перезапускался (Review Focus 2).
  - `cron`: ручной запуск задания → 200 от `/api/cron/run`.
  - `backup` → файлы появились; `restore` с них → сайт отвечает, заявка на месте.
  - В конце — `down -v`, scratch удалить.
- [ ] **Step 2:** реализация до зелёного `smoke.sh`.
- [ ] **Step 3:** Коммит `feat(deploy): compose стенда на VPS — TLS за Cloudflare, задачи, копии баз, команда senim`.

### Task 6: CI — публикация в GHCR

**Files:**
- Modify: `.github/workflows/v2.yml`

**Interfaces:**
- Consumes: цели образов из Tasks 4–5.
- Produces: `ghcr.io/cemeteryplaya/senim-platform/{identity,web,web-migrate,web-stand,tools}:{sha-<7>,main}`.

- [ ] **Step 1:** матрица `images` — добавить `web-migrate` (`apps/web/Dockerfile`, target `migrate`), `web-stand` (target `stand`), `tools` (`deploy/vps/tools.Dockerfile`); `platforms: linux/amd64`; SBOM и скан — для всех.
- [ ] **Step 2:** новая задача `publish`: `needs: [proto, go, web, images, smoke]`, `if: github.event_name == 'push' && github.ref == 'refs/heads/main'`, `permissions: { contents: read, packages: write }` только у неё; `docker/login-action` с `GITHUB_TOKEN`; сборка из кэша `gha` той же матрицы и `push: true` с тегами `sha-${GITHUB_SHA::7}` и `main`. Общие `permissions` workflow остаются `contents: read`. Комментарий «Только проверки: деплоя здесь нет» поправить: публикация образов есть, деплоя нет.
- [ ] **Step 3:** задача `ghcr-cleanup` после `publish`: оставить 10 последних версий с тегом `sha-*` на пакет и версию с тегом `main` (`actions/delete-package-versions` — проверить через Context7 его параметры для контейнерных пакетов и то, что он не удаляет версию с тегом `main`; если не умеет — `gh api` по документации GitHub REST, без выдуманных эндпоинтов).
- [ ] **Step 4:** проверка синтаксиса — `actionlint` (через `go run github.com/rhysd/actionlint/cmd/actionlint@latest` или `docker run rhysd/actionlint`); реальный прогон — после пуша владельцем. Коммит `ci: образы стенда в GHCR после зелёных проверок main`.

### Task 7: инструкция для владельца и документы

**Files:**
- Create: `docs/deploy/vps.md`
- Modify: `docs/prod-readiness.md` (ссылка: показ PayLink — стенд на VPS, раздел 4 «Стенд сейчас — только для машины разработчика» — дополнить), `docs/PROGRESS.md`, `CLAUDE.md` корня — строка про `deploy/vps/` в схеме каталогов.

- [ ] **Step 1:** `docs/deploy/vps.md`, по шагам, для человека без опыта Docker:
  1. VPS: x86-64, 2 vCPU, 4 ГБ, 40 ГБ, Ubuntu 24.04 LTS, публичный IPv4. Установка Docker (официальный скрипт или пакеты — ссылка на документацию Docker).
  2. Межсетевой экран: `ufw` — SSH и `443` только с диапазонов `https://www.cloudflare.com/ips/` (команды).
  3. Cloudflare: домен в Cloudflare, A-запись на IP VPS с прокси; SSL/TLS → Origin Server → Create Certificate (на `<домен>` и `*.<домен>`), сохранить как `/opt/senim/tls/origin.pem` и `origin-key.pem`; режим **Full (strict)**; «Always Use HTTPS».
  4. GHCR: токен GitHub (classic) с `read:packages`; `docker login ghcr.io`.
  5. `docker run --rm -v /opt/senim:/out ghcr.io/cemeteryplaya/senim-platform/tools:main install`, затем `/opt/senim/senim init <домен>`, `senim up`, `senim memo` — памятку отправить PayLink.
  6. Обновление: `senim up`; откат: `SENIM_TAG=sha-xxxxxxx senim up`; пересев: `senim reseed`; копии: где лежат, как восстановить.
  7. Что на стенде не боевое: моки входа, подписи, оплаты; данные — фиктивные; `robots.txt` закрыт.
- [ ] **Step 2:** обновить ссылки в `prod-readiness.md`, `PROGRESS.md`, `CLAUDE.md`. Коммит `docs: инструкция стенда на VPS и памятка PayLink`.

---

## Порядок и проверки группы

Tasks 1–2 (реестр) и 3–7 (стенд) независимы по коду, кроме того, что сид Task 4 должен засевать мастеров с реквизитами (уже так). Полная проверка (`go test ./...`, линтеры, `npm --prefix apps/web run check` с `DATABASE_URL` тестовой базы) — после Task 2 и после Task 7; e2e (`playwright.v2.config.ts`) — после Task 2 (экран оператора) и Task 4 (сид). Порты и контейнеры после проверок — закрыть.
