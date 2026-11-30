# Готовность к проду: требования банка, экраны за флагами, переключение на v2 — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** сайт проходит чек-лист банка (как только придут реквизиты и логотипы), экраны Фазы 2 перенесены на `@/kit`, v2 живёт на корневых адресах, v1 удалён.

**Architecture:** реквизиты — один файл `src/config/company.ts`, из него собираются подвал, согласия, оферта и политика; prod не стартует без реквизитов. Экраны за флагами строятся под `(app)/v2` по правилам v3, затем одна задача переносит дерево `(app)/v2` в корень, удаляет `(legacy)` и `src/ui`, включает переадресацию `/v2/*` → `/*`.

**Tech Stack:** Next.js 16 (App Router; читать `apps/web/node_modules/next/dist/docs/` перед API Next), TypeScript, Tailwind, `@/kit`, vitest (unit/integration), Playwright (`playwright.v2.config.ts`), zod.

**Spec:** `docs/superpowers/specs/2026-11-30-prod-readiness-merchant-switch-design.md` — читать целиком; разделы 5.x и 7 — требования задач.

## Global Constraints

- Правила `CLAUDE.md`, `apps/web/CLAUDE.md`, `apps/web/AGENTS.md`; вид — `docs/design/v3/rules.md`, `checklist.md`, `components.md`. Экраны — только из `@/kit`. Тексты — только русские, только из `src/i18n/ru`.
- Никаких выдуманных реквизитов, названий провайдеров, номеров, органов. Нет значения — `null`, фраза опускается.
- В пользовательских текстах и PDF нет: `[`+кириллица+`]`-заглушек, «черновик»/«проект»/«рабочая редакция» как пометки документа, «требует юридической проверки», «демо», «тест*», «Lorem». Статус заявки «Черновик» — состояние, не пометка (явное исключение в тесте).
- У покупателя и мастера нет слов «комиссия» и «эскроу» (тест `forbidden-words`). Деньги покупателя не проходят через счета ТОО — и в новых текстах.
- Платёжный партнёр (владелец, 30.11): покупатель платит партнёру, партнёр держит деньги до приёмки и выплачивает мастеру цену минус гарантию 6%, гарантию — ТОО. Фразу интерфейса «деньги в банке под защитой» не менять.
- Демо-режима нет. `PAYMENT_PROVIDER` prod = `manual`, запрет `freedompay` вне staging не трогать.
- `/api/**` (в т. ч. `/api/v2/...`) не переименовывать и не переадресовывать.
- Версия согласия — латиница, цифры, точка, дефис, ≤ 32 символов. Новые версии: `2026-11-30-r1`.
- Тесты: между задачами — точечные (`npx vitest run --project unit <пути>`, `npx tsc --noEmit`, `npx eslint <пути>`). Полный check — раз на группу, строго так: `cd /d/senim-platform && cd apps/web && U=postgresql://postgres:postgres@localhost:5442/senim_v2web_test && DATABASE_URL=$U TEST_DATABASE_URL=$U npm run check`.
- Базы — только `senim_v2web_test`, `senim_v2web_e2e` на 5442. Порты 3000/3100/5440/5442 не занимать; e2e/стенд — 3110 (флаги включены — 3111). Любой запущенный сервер закрыть сразу после проверки.
- Файлы — UTF-8, LF; правки — Edit/Write (не PowerShell `Set-Content`). Пути и команды без подстроки «точка + env».
- Коммит на задачу: Conventional Commits по-русски, тело «почему / что / как проверено», последняя строка `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Без пуша.
- Субагенты не запускают своих субагентов. Спорное — решить, записать в отчёт как «Ruling: что — почему — цена ошибки».

## Review Focus

1. Человек со старой закладкой или ссылкой из уведомления `/v2/deals/42?tab=money#x` попадает на `/deals/42?tab=money#x`; `/v2` → `/`; `/v2x` — не переадресуется; `/api/v2/healthz` работает как раньше. → тесты в Task 10.
2. Человек на шаге согласия после входа (непройденный онбординг) открывает «Политику конфиденциальности» из текста или подвала — страница открывается, а не уводит обратно на шаг. → тест в Task 3.
3. Стенд без реквизитов: подвал, согласие, оферта, политика не показывают пустых «БИН:», «—», «null», «undefined», «[…]». → тест в Tasks 1–4 (общая проверка `assertNoPlaceholders`).
4. Телефон, шрифт 200 %, 360 px: подвал с реквизитами и логотипами не вылезает за экран и не перекрывается доком/панелью вкладок. → e2e-снимок в Task 4.
5. Флаг выключен: прямой адрес экрана Фазы 2 (`/v2/measurer`, `/v2/inspiration`, `/v2/executor/portfolio/from-deal/1`) — «Страница не найдена», а не ошибка 500 и не заглушка; пунктов меню нет. → тесты в Tasks 6–9.

---

## Группа 1 — реквизиты, тексты, документы, подвал

### Task 1: Реквизиты организации и запрет старта prod без них

**Files:**
- Create: `apps/web/src/config/company.ts`, `apps/web/src/config/company.test.ts`
- Create: `apps/web/src/i18n/placeholders.ts` (проверка текстов), `apps/web/src/i18n/placeholders.test.ts`
- Modify: `apps/web/src/platform/env.ts` (`appEnvChecks`), `apps/web/src/platform/env.test.ts`

**Interfaces:**
- Produces:
  - `type PaymentPartnerKind = "bank" | "payment-organization"`
  - `type Company = { legalName: string | null; bin: string | null; legalAddress: string | null; phone: string | null; email: string; pdResponsible: { name: string | null; phone: string | null; email: string | null }; paymentPartner: { name: string | null; kind: PaymentPartnerKind | null }; processors: { signature: string | null; sms: string | null; hosting: string | null }; pdAuthority: string | null; documentsEdition: string | null /* дата редакции оферты и политики, ДД.ММ.ГГГГ */ }`
  - `export const company: Company` — все поля `null`, `email: brand.support.email` (домена нет).
  - `export function missingCompanyFields(c?: Company): string[]` — пути пустых обязательных полей (`"legalName"`, `"pdResponsible.name"`, …); обязательны все поля, кроме `email` (всегда есть).
  - `export function findPlaceholders(text: string): string[]` — найденные запрещённые фрагменты (регулярки из Global Constraints); `export function assertNoPlaceholders(texts: Iterable<string>, allow?: ReadonlySet<string>): void` — бросает с перечнем.

- [ ] **Step 1: тесты.** `company.test.ts`: `missingCompanyFields(company)` содержит `"bin"` и `"paymentPartner.name"`; для полностью заполненного объекта — `[]`; `email` никогда не в списке. `placeholders.test.ts`: `findPlaceholders("ТОО [наименование]")` → непусто; `"Шаблон требует юридической проверки"`, `"Черновик, требует юридической проверки"`, `"демо-режим"`, `"Lorem ipsum"`, `"null"`, `"undefined"` как отдельные слова → непусто; `"Цена 200 000 ₸"`, `"[ИИН]"` из маскировки ИИ не входят в пользовательские тексты — тест на обычный текст → `[]`. `env.test.ts`: `parseEnv` с `APP_ENV=prod` и `NODE_ENV=production` бросает ошибку, в сообщении `src/config/company.ts` и `bin`; при `APP_ENV=staging` — не бросает из-за реквизитов. Функцию пустых полей подменять не нужно: `appEnvChecks` получает её результатом параметра или читает `company` — так, чтобы тест prod с заполненными реквизитами можно было написать (внедрить `missingCompanyFields` через аргумент `parseEnv`/`Checks` по образцу соседних проверок).
- [ ] **Step 2:** `npx vitest run --project unit src/config/company.test.ts src/i18n/placeholders.test.ts src/platform/env.test.ts` — FAIL.
- [ ] **Step 3:** реализовать. Сообщение проверки: `issue("COMPANY", "не заполнены реквизиты в src/config/company.ts: <поля через запятую>")` (если тип `issue` принимает только имена переменных — расширить тип ключом `"COMPANY"`, не ломая формат остальных сообщений).
- [ ] **Step 4:** те же тесты — PASS; `npx tsc --noEmit`.
- [ ] **Step 5:** проверить, что существующие тесты, которые строят prod-окружение (`grep -rn "APP_ENV.*prod" src --include=*.test.ts`), не упали; если падают — передать им заполненный объект реквизитов, а не ослаблять проверку.
- [ ] **Step 6: Commit** `feat(web): реквизиты организации в одном файле; prod не стартует без них`.

### Task 2: Тексты без заглушек — согласия, PDF, лендинг, шаг оплаты

**Files:**
- Modify: `apps/web/src/i18n/ru/consent.ts`, его тест закреплённого хэша (`src/modules/identity/consent-text.test.ts`)
- Modify: `apps/web/src/app/(app)/v2/consent/ConsentForm.tsx`, `apps/web/src/app/(app)/v2/deals/[id]/_parts/BankConsentText.tsx` (убрать `Notice` с `doc.draft`)
- Modify: `apps/web/src/modules/documents/templates/common.ts`, `contract.ts`, `acceptance-act.ts`, `release-receipt.ts` (+ `templates.test.ts`)
- Modify: `apps/web/src/i18n/ru/app/guest.ts` (`photoCaption`), `apps/web/src/app/(app)/v2/_home/GuestLanding.tsx`, `landing-media.ts`
- Modify: тексты шага оплаты в режиме `manual` (найти: `grep -rn "реквизит" src/i18n/ru/app`)
- Create: `apps/web/src/i18n/no-placeholders.test.ts`

**Interfaces:**
- Consumes: `company`, `assertNoPlaceholders`, `findPlaceholders` (Task 1).
- Produces: `ConsentDocument` без поля `draft`; `CONSENT_DOCUMENTS` собираются из `company` при загрузке модуля; версии обоих видов — `2026-11-30-r1`.

- [ ] **Step 1: тест `no-placeholders.test.ts`:** обходит все строки объекта `ru` (рекурсивно; функции вызывать с образцовыми аргументами не нужно — только строковые листья), все тексты `CONSENT_DOCUMENTS`, и тексты, которые выдают шаблоны PDF на образцовых данных из `templates.test.ts` (заголовки, абзацы, колонтитулы) → `assertNoPlaceholders` без нарушений. Разрешённые исключения — явным списком ключей с комментарием (статусы «Черновик» заявки, слова в текстах оператора, если они — не пометка документа; пометка мока подписи в `signature-sheet.ts` — Ruling P5-5, остаётся).
- [ ] **Step 2:** запустить — FAIL (найдёт `[наименование ТОО, БИН]`, `DRAFT`, `LEGAL_REVIEW_NOTICE`, «Фото для примера» и др.).
- [ ] **Step 3: согласия.** Убрать `DRAFT` и поле `draft` (и показ в `ConsentForm`/`BankConsentText`). Заглушки заменить фразами из `company`: оператор ПДн — «ТОО «…», БИН …, …» (части без значения опускаются, при полностью пустом — фраза «Собственник и оператор персональных данных — товарищество, которому принадлежит площадка «Сенім»» без реквизитов; формулировку выбрать так, чтобы она была правдой при любом наборе полей); ответственное лицо; обработчики — платёжный партнёр, сервис подписи, SMS-сервис, хостинг в РК (только названные); отзыв — «в разделе «Мои данные» или по адресу <email>»; уполномоченный орган — `company.pdAuthority` или «в уполномоченный орган в сфере защиты персональных данных»; сроки хранения — таблица правового исследования A.3 (`docs/legal/2026-11-07-legal-research.md`) короткими пунктами. В `BANK_TRANSFER` — «банк-партнёр» в заголовке вида и цели не трогать (инвариант текста интерфейса), а раздел «3. Банк-партнёр» — из `company.paymentPartner`. Версии — `2026-11-30-r1`; обновить закреплённый хэш в тесте.
- [ ] **Step 4: PDF.** Удалить `LEGAL_REVIEW_NOTICE` из `common.ts` и колонтитулов; в `release-receipt.ts` убрать крупную пометку, оставить честное «Не является формой банка» отдельной строкой, если без неё документ читается как банковская форма (Ruling). `TEMPLATE_EDITION = "ред. 2026-11-30, ТЗ MVP v1.0"`. Комментарии «ПРОЕКТ до юридической проверки» в коде заменить нейтральными (проверку организует владелец).
- [ ] **Step 5: лендинг.** Подпись под фото первого экрана убрать полностью (и «Фото для примера», и «Работа мастера · Астана»: стоковое фото не выдаём за работу конкретного мастера); `captionOf`, `photoCaption`, `temporary` у `HeroPhoto` — удалить, если больше не нужны (манифест `stand-photos` не трогать).
- [ ] **Step 6: шаг оплаты.** Открыть, что видит покупатель на шаге оплаты при `PAYMENT_PROVIDER=manual` (экраны `deals/[id]` v2). Если текст отсылает к «реквизитам из оферты», которых там нет, — заменить честным текстом без «демо»/«тест»: что оплата идёт через платёжного партнёра и что делать сейчас (по факту продукта — ждать подтверждения оператора / связаться с поддержкой). Ruling в отчёт.
- [ ] **Step 7:** `npx vitest run --project unit src/i18n src/modules/identity/consent-text.test.ts src/modules/documents/templates "src/app/(app)/v2/consent" "src/app/(app)/v2/_home"` — PASS; `npx tsc --noEmit`.
- [ ] **Step 8: Commit** `fix(web): тексты без заглушек и пометок — согласия, PDF, лендинг, шаг оплаты`.

### Task 3: Страницы «Публичная оферта» и «Политика конфиденциальности»

**Files:**
- Create: `apps/web/src/i18n/ru/legal.ts` (оба документа), подключить в `src/i18n/ru/index.ts`
- Create: `apps/web/src/app/(app)/v2/offer/page.tsx`, `apps/web/src/app/(app)/v2/privacy/page.tsx`, `apps/web/src/app/(app)/v2/_legal/LegalDocumentView.tsx`, тесты рядом (`page.test.tsx`)
- Modify: барьеры онбординга/входа, если они перехватывают эти адреса (`_shell/auth.ts`, `onboarding.ts`)

**Interfaces:**
- Consumes: `company`, `assertNoPlaceholders`.
- Produces:
  - `type LegalSection = { id: string; heading: string; paragraphs: string[] }`
  - `type LegalDocument = { version: string; title: string; edition: string | null; sections: LegalSection[] }`
  - `export function publicOffer(c?: Company): LegalDocument`, `export function privacyPolicy(c?: Company): LegalDocument` в `ru/legal.ts`
  - адреса `to("/offer")`, `to("/privacy")` — их используют Task 4 и Task 10.

- [ ] **Step 1: тесты.** `ru/legal.test.ts`: оба документа на пустом `company` и на заполненном проходят `assertNoPlaceholders`; на заполненном — содержат БИН, наименование и платёжного партнёра; в оферте есть «6%» и нет слова «комиссия»; есть фраза о том, что деньги покупателя не поступают на счета ТОО; оферта не упоминает замеры, отзывы, ИИ, витрину (Фаза 1). `page.test.tsx`: гость видит заголовок и все `heading` разделов; вошедший с непройденным согласием — страница открывается (нет `redirect` на `/consent`) — Review Focus 2.
- [ ] **Step 2:** запустить — FAIL.
- [ ] **Step 3: тексты.** Написать оба документа по разделу 5.3 спеки и «Оплата» раздела 7: источники — `docs/legal/2026-11-07-legal-research.md`, ADR-009/014/015/016 (`docs/adr/`, `apps/web/docs/adr/`), `ru/consent.ts`, `modules/documents/templates/contract.ts`, ТЗ `apps/web/docs/tz/`. Оферта — договор площадки (присоединение, предмет, роли, порядок сделки по статусам ТЗ п. 9, одна оплата / одна выплата, гарантия 6% с мастера вниз до тиына, покупатель платит только цену мастера, спор и роль оператора ровно как в продукте, раскрытие контактов после оферты сделки, ПДн — ссылка на политику, ответственность, изменение оферты, реквизиты). Политика — Закон РК «О персональных данных и их защите»: оператор, категории данных, цели, основания, сроки (A.3), передача (только названные обработчики), хранение в РК, шифрование ИИН/БИН и IBAN, права, отзыв, cookie (перечислить фактические cookie приложения: `grep -rn "cookies()" src`), контакты. Никаких обещаний сверх продукта. Реквизиты — только из `company`. `version: "2026-11-30-r1"`, `edition` — `company.documentsEdition`.
- [ ] **Step 4: страницы.** `LegalDocumentView`: `PageTitle` с «Назад», строка «Редакция от …» (если `edition`), на компьютере — `Split` с оглавлением якорями (как «О сервисе»), разделы `Section` с `id`, текст `text-body`. Страницы публичные, без `userPastOnboarding`-перехвата; `metadata.title`; индексируются.
- [ ] **Step 5:** тесты — PASS; `npx tsc --noEmit`; `npx eslint "src/app/(app)/v2/offer" "src/app/(app)/v2/privacy" "src/app/(app)/v2/_legal" src/i18n/ru/legal.ts`.
- [ ] **Step 6: Commit** `feat(web): публичная оферта и политика конфиденциальности`.

### Task 4: Подвал, логотипы карт, «Услуги и цены»

**Files:**
- Create: `apps/web/src/app/(app)/_shell/SiteFooter.tsx` (+ тест), `apps/web/public/payments/` (официальные SVG: `visa.svg`, `mastercard.svg`, `visa-secure.svg`, `mastercard-id-check.svg`; для тёмной темы — разрешённые правообладателем версии)
- Modify: оболочки гостя (`_shell/DesktopShell.tsx`, `MobileShell.tsx` или место, где рисуется гостевая страница), `src/app/(app)/v2/_home/GuestHome.tsx`, `GuestLanding.tsx` (старый `Footer` удалить), `src/app/(app)/v2/about/page.tsx`, `about/anchors.ts`, `src/i18n/ru/app/guest.ts`, `src/i18n/ru/app/shell.ts`, профиль и «Помощь» (ссылки на документы для вошедших)
- Test: `e2e-v2/` — новый сценарий подвала (телефон iPhone UA и компьютер)

**Interfaces:**
- Consumes: `company`, `to("/offer")`, `to("/privacy")`, `ABOUT_ANCHORS`.
- Produces: `SiteFooter` (без пропсов или `{ device }`); якорь `ABOUT_ANCHORS.services` для «Услуги и цены».

- [ ] **Step 1: логотипы.** Взять официальные файлы у правообладателей (Visa brand assets, Mastercard Brand Center — публичные страницы для мерчантов). Не рисовать и не перекрашивать. Если скачать официальные файлы не удаётся — остановиться и сообщить в отчёте (BLOCKED), подвал без логотипов не выдумывать. Источник каждого файла — в `public/payments/SOURCES.md`.
- [ ] **Step 2: тесты.** `SiteFooter.test.tsx`: на пустом `company` нет строк «БИН», «Адрес» и т. п. без значения, нет `null`/`undefined`/«—» (через `assertNoPlaceholders`); на заполненном — наименование, БИН, адрес, телефон, e-mail, «© <год> <наименование>»; ссылки «О сервисе», «Услуги и цены», «Помощь», «Публичная оферта», «Политика конфиденциальности» ведут на `to(...)`-адреса; есть 4 `img` с осмысленным `alt`. Тест оболочки: у гостя подвал есть на телефоне и компьютере; у вошедшего — нет. Тест «О сервисе»: раздел «Услуги и цены» с якорем, покупатель — «0 ₸ за пользование», мастер — «Гарантия оплаты и клиента (6%)» и пример из `computeDealMoney`; второго раздела о цене нет (объединить с «Сколько это стоит», якорь `price` сохранить как переадресацию на тот же раздел или заменить ссылки на него — ссылки лендинга «Подробнее» не должны сломаться).
- [ ] **Step 3:** FAIL → реализовать по `rules.md`: подвал тихий, текст `text-sub text-muted`, ссылки ≥ 48 px, логотипы одной высоты (~24 px), на телефоне — в конце прокрутки над доком/панелью вкладок (поле снизу под высоту дока). Для вошедших — ссылки на оферту и политику в профиле и в «Помощи».
- [ ] **Step 4:** unit-тесты — PASS; e2e: `npx playwright test -c playwright.v2.config.ts <новый файл>` — подвал виден целиком на iPhone UA 360 px при шрифте 200 % и на компьютере (Review Focus 4); снимки открыть и посмотреть самому.
- [ ] **Step 5: Commit** `feat(web): подвал с реквизитами, документами и логотипами карт; «Услуги и цены»`.

### Task 5: Без фото засеянных заказов

**Files:**
- Delete: `apps/web/public/demo/**`
- Modify: `apps/web/src/seed/portfolio-files.ts`, `apps/web/src/seed/deals.ts`, `apps/web/src/modules/files/providers/static.ts` (если ссылается на `demo`), `apps/web/src/proxy.ts` (если пропускает `/demo`)

- [ ] **Step 1:** `grep -rn "demo/" src e2e-v2 scripts` — составить перечень потребителей.
- [ ] **Step 2:** сид засеянных работ/портфолио — на фото из `stand-photos` (ключи `StandPhotoKey`) либо без фото; критерий — e2e, которые смотрят фото работ, остаются зелёными. Фото интерфейса (`stand-photos`, `app-screens`, `role-photos`, `choice-photos`) не трогать.
- [ ] **Step 3:** `npx vitest run --project unit src/seed src/modules/files` — PASS; `npx tsc --noEmit`.
- [ ] **Step 4: Commit** `chore(web): убраны фото засеянных заказов`.

**Конец группы 1:** полный check (строка из Global Constraints) и `npx playwright test -c playwright.v2.config.ts` (пересев `senim_v2web_e2e` по README e2e-v2; после пересева удалить `%TEMP%/senim-e2e-v2*`). Серверы закрыть.

---

## Группа 2 — экраны за флагами на `@/kit` (спека 5.7)

Общее для Tasks 6–9: перенос только вёрстки; модули не менять. Источник — соответствующие экраны `src/app/(legacy)/**` (поведение, тексты из `ru`), вид — v3. Каждый экран: флаг выключен — `notFound()` (и пункта меню нет); флаг включён — работает. Тест «флаг выключен» — unit/int; тест «флаг включён» — int или e2e на сервере 3111 с флагом. Тексты v1, которые нужны, — переиспользовать; новые — в `ru/app/*`.

### Task 6: `preContractFlows` — замерщик и замеры мастера

**Files:** Create `src/app/(app)/v2/measurer/page.tsx`, `src/app/(app)/v2/measurer/[id]/page.tsx` (+ форма), `src/app/(app)/v2/executor/measurements/page.tsx`; Modify `_shell/auth.ts` (`homeFor`/`homePathFor`: роль `MEASURER` при выключенном флаге → `to("/profile")`), `_shell/nav.ts`, части карточки сделки и главной мастера v2, где в v1 был блок замера (`(legacy)/deals/[id]/page.tsx`, `(legacy)/_home/ExecutorHome.tsx`).

- [ ] **Step 1: тесты:** флаг выкл. — `/v2/measurer`, `/v2/measurer/1`, `/v2/executor/measurements` → not found; вход замерщика → `/v2/profile`; в меню нет «Замеры». Флаг вкл. — список визитов замерщика и форма замера отправляют то же, что v1 (через те же функции модуля).
- [ ] **Step 2:** FAIL → реализовать → PASS (`npx vitest run --project unit <пути>`, int — с `DATABASE_URL` тестовой базы).
- [ ] **Step 3: Commit** `feat(web): замеры (preContractFlows) на новых компонентах`.

### Task 7: `inspiration` — вдохновение

**Files:** Create `src/app/(app)/v2/inspiration/page.tsx`, `src/app/(app)/v2/inspiration/[id]/page.tsx`; Modify `_shell/nav.ts`.

- [ ] **Step 1: тесты:** флаг выкл. — not found и нет пункта меню; вкл. — лента и карточка, «Хочу похожее» ведёт в мастер заявки v2 (`to("/requests/new?like=…")` — сверить с параметрами мастера заявки).
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3: Commit** `feat(web): вдохновение (inspiration) на новых компонентах`.

### Task 8: `dealPortfolio` — работа из сделки в портфолио

**Files:** Create `src/app/(app)/v2/executor/portfolio/from-deal/[dealId]/page.tsx`; Modify карточку сделки мастера v2 (шаг «Добавить в портфолио» после закрытия — как `NextStep` v1).

- [ ] **Step 1: тесты:** флаг выкл. — нет шага на карточке и страница not found; вкл. — шаг виден мастеру закрытой сделки, страница открывает черновик работы (как v1, `result.draft`), чужая сделка — 404.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3: Commit** `feat(web): работа из сделки в портфолио (dealPortfolio) на новых компонентах`.

### Task 9: Мастер заявки — `ai` и `materialsCalculator`; сверка остальных флагов

**Files:** Create `src/app/(app)/v2/requests/new/_ai/*` (описание, подсказка сегмента, визуализация — по `(legacy)/_components/ai-assistant/*`), калькулятор материалов в шаге мастера заявки v2 (по `(legacy)/requests/new/page.tsx` `calculator`); сверка `reviews`, `clientPhoneConsent`, `publicShowcase`, `executorHandSignsAct`: есть ли в v1 UI, которого нет в v2 — перенести.

- [ ] **Step 1:** таблица «флаг → UI v1 → UI v2 → что перенести» в отчёт исполнителя (по `grep` флагов и функций модулей, которые их читают).
- [ ] **Step 2: тесты** на каждый перенесённый кусок: флаг выкл. — элемента нет; вкл. — есть и вызывает ту же функцию модуля.
- [ ] **Step 3:** FAIL → реализовать → PASS.
- [ ] **Step 4: Commit** `feat(web): ИИ-помощник, калькулятор и остальные флаги на новых компонентах`.

**Конец группы 2:** полный check; e2e v2 (флаги выкл.) + выборочно на 3111 с флагами вкл. Серверы закрыть. Сверка: `find "src/app/(legacy)" -name page.tsx` — у каждого адреса есть экран v2 (скрипт из спеки, раздел 5.7), кроме `register` (заменён входом v2) и `[...missing]`.

---

## Группа 3 — переключение и готовность

### Task 10: v2 на корень, удаление v1

**Files:**
- Move: `apps/web/src/app/(app)/v2/**` → `apps/web/src/app/(app)/**` (группа `(home)` → корень)
- Delete: `apps/web/src/app/(legacy)/**`, `apps/web/src/ui/**`, `src/app/(app)/v2/[...rest]`, `_shell/Moving.tsx`, `_shell/OperatorMoving.tsx`, `_shell/legacy-routes.ts` (+ тесты), `apps/web/e2e/**` (v1), неиспользуемые картинки v1 в `public/`, неиспользуемые тексты v1 в `ru`
- Modify: `_shell/paths.ts` (`BASE = ""`; `legacy` и `v2Href` удалить с вызовами), `next.config.ts` (`redirects`), `src/app/manifest.ts`, `public/sw.js`, `src/app/offline/route.ts`, `src/platform/stand-gate.ts`, `src/modules/identity/return-to.ts`, `src/modules/notifications/*` (если строят `/v2`), cookie с `path` `/v2`, `playwright.v2.config.ts` и `e2e-v2/**`, все тесты с `/v2`, `src/kit/guards.test.ts` (пути сканирования), `src/app/global-error.tsx`, `src/app/offline/route.ts` (импорты `@/ui`)
- Move: то, что модули и сид берут из `@/ui` (`format`, `cn`, `brand`, `fonts`, `tokens.css` при необходимости) → `src/lib/` (или `src/kit/`, если это вид) с обновлением 12 импортов
- Modify docs: `CLAUDE.md` (строки про v1/v2 и `/v2`), `apps/web/CLAUDE.md`, `docs/design/v3/*` (упоминания `/v2`), `docs/PROGRESS.md`

**Interfaces:**
- Consumes: все экраны групп 1–2 под `(app)/v2`.
- Produces: корневые адреса; `to(path)` = путь как есть.

- [ ] **Step 1: тесты переадресации** (`next.config.test.ts` или int по `redirects()`): `/v2` → `/` (308/301), `/v2/deals/42?tab=money` → `/deals/42?tab=money`; `/v2x` — нет правила; `/api/v2/healthz` — нет правила (Review Focus 1). Тест `paths.test.ts` — пустой префикс.
- [ ] **Step 2:** FAIL → перенос дерева (`git mv`, чтобы сохранить историю), удаление v1, правки по списку Files. Импорты `@/ui` вне v1 перенести первыми, затем удалить `src/ui`.
- [ ] **Step 3:** `grep -rn '"/v2' src e2e-v2 public` — остались только `/api/v2` и правило переадресации; `grep -rn "(legacy)\|@/ui" src` — пусто.
- [ ] **Step 4:** `/ui-kit` в `APP_ENV=prod` — not found (тест существующий или новый).
- [ ] **Step 5:** полный check — PASS; e2e v2 (с корневыми адресами) — PASS. Серверы закрыть.
- [ ] **Step 6: Commit** `feat(web)!: новый интерфейс на корневых адресах, старый удалён` (тело: переадресация `/v2`, что удалено, как проверено).

### Task 11: Готовность к проду — список и прогон чек-листа банка

**Files:** Create `docs/prod-readiness.md`; Modify `docs/PROGRESS.md`.

- [ ] **Step 1:** `docs/prod-readiness.md` по спеке 5.9 и разделу 7: каждая переменная и внешний сервис, которые требует `APP_ENV=prod` (`env.ts`, конфиги Go-сервисов `services/*/`, `deploy/compose`), что сейчас мок, у кого данные; домен и почта; реквизиты и логотипы (`company.ts`); платёжный партнёр и интеграция оплаты (сейчас `manual`); подпись; SMS/Telegram Gateway; хостинг в РК; бэкапы и их ротация; задачи удаления данных по срокам политики (их нет); оферта при включении флагов — новая редакция; вопрос «деньги в банке под защитой», если партнёр — не банк. Только перечень со ссылками на код.
- [ ] **Step 2:** продакшн-сборка на 3110 (как в памяти проекта: `.next-prod`, переменные стенда в командной строке; откатить правку `tsconfig.json`, которую дописывает `next build`). Обойти ссылками все публичные страницы (лендинг, «О сервисе», «Помощь», каталог, мастера, профиль мастера, оферта, политика, вход) и каждую ссылку подвала и меню — ни одного 404/500 (скрипт обхода по `href`, не руками). Снимки телефона (iPhone UA) и компьютера, светлая и тёмная тема — открыть и проверить по `checklist.md`. Сервер закрыть.
- [ ] **Step 3:** таблица «пункт чек-листа банка → закрыт / ждёт данных (каких)» — в `docs/PROGRESS.md` и в отчёт.
- [ ] **Step 4: Commit** `docs: готовность к проду и прогон чек-листа банка`.
