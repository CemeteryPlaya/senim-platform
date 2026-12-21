# Вход «телефон + имя»: ФИО и ИИН — при заключении оферты, почта — в профиле

Дата: 13.12.2026. Статус: спека, редакция 6 (ревью: 6 → 7 → 7 → 7 → 8/10; пункты ревью 5 закрыты).
Источник: решение владельца 13.12.2026 (основателю неудобен сайт: лишние действия на старте).

## 1. Зачем

Сейчас после кода из SMS человек проходит три обязательных шага: согласие на ПДн → «знакомство» (ФИО полностью + ИИН, один раз, без права исправить) → подтверждение почты кодом. Это три экрана и чувствительные данные до того, как человек увидел сервис. ИИН и полное ФИО по процессу нужны только для договора (оферта) и для регистрации мастера (сторона договора, реестр субмерчантов). Почта нужна для копии акта и реестра.

## 2. Решения владельца (не обсуждаются)

1. Первые шаги после кода: **согласие** (как есть) → **одно поле «Имя»** («как к вам обращаться»). Больше шагов входа нет.
2. **Полное ФИО и ИИН покупатель вводит при заключении оферты** — до того, как его действие может сделать оферту обязательной. **Мастер** — в анкете мастера (`/register/executor`).
3. **Почта — не шаг входа.** Подтверждается в профиле; требуется только там, где нужна по процессу.

## 3. Что не меняется (инварианты)

- Согласие на ПДн — первым шагом, до сбора любых данных; текст и версия согласия не меняются (он уже перечисляет ФИО, ИИН, телефон — сервис по-прежнему их собирает, только позже).
- ИИН: только в identity, envelope-шифрование, слепой индекс, в web — последние 4 цифры; «один ИИН — один человек»; ФИО + ИИН записываются один раз (`RecordPerson`), лимит 5 попыток в час; раскрытие — только в договоре и реестре (ADR-014, ADR-017). Полный ИИН не попадает ни в адрес, ни в хранилище браузера, ни в журнал.
- Контакты сторон скрыты до заключения оферты.
- Сотрудников (оператор, админ, замерщик) шаги входа не касаются.
- Тексты — только из `ru`, без «комиссия», «эскроу».
- **Новое правило (закрепляется кодом):** сделка (и её оферта-документ, выпускаемый в `createDeal`) не создаётся, пока у покупателя не записаны ФИО и ИИН.

## 4. Новое понятие: «имя» (display name)

### identity (владелец ПДн)
- Миграция: **`users.display_name text NULL`** — имя хранится в таблице `users`, а не в `persons`: `User` (proto) строится из строки `users` (`userProto`, `services/identity/internal/session.go`) в семи местах (`authenticate.go`, `verify.go`, `roles.go` ×3, `party.go`, `stand.go`), и имя приходит в каждом из них без join. `persons` не меняется.
- Правило имени: после `trim` и схлопывания пробелов 1–60 символов, хотя бы одна буква (любой алфавит), без управляющих символов. Длина в Go — через `jsLen`, как `validFullName` (`kzid.go`), чтобы граница совпала с zod. Это не юридическое ФИО.
- `User` (proto) получает `display_name`; `userProto` его заполняет. Так web обновляет имя в проекции при каждом входе и `Authenticate` (`projectUser`), и пересев базы web не заставляет вводить имя заново.
- Новый метод `SetDisplayName(session_token, display_name, idempotency_key) → User`:
  - вызывающий — только `web` (`requireCaller`; тест `caller_policy_test.go`);
  - роли CLIENT/EXECUTOR, иначе `role_forbidden`;
  - **имя можно менять** (не данные договора); пишет `users.display_name`;
  - повтор по ключу — тот же ответ; другой запрос с тем же ключом — `idempotency_key_reused`;
  - то же имя повторно — без записи и без аудита (как `UpdateContacts`);
  - аудит — событие `user.display_name_changed` (без значения) в outbox в той же транзакции.
- Коды ошибок: `invalid_request`, `session_invalid`, `caller_forbidden`, `role_forbidden`, `display_name_invalid`, `idempotency_key_reused`; список кодов в комментарии proto обновляется.
- `SeedUser` получает `display_name`; данные сида web (`src/seed/data.ts`) получают **явное поле `displayName`** у покупателей и мастеров (из ФИО его не выводим: в сиде есть и «Имя Фамилия», и «Фамилия Имя»); сид передаёт его в identity. Сотрудникам имя не задаётся.
- После правки proto и запросов: `buf generate`, `sqlc generate`.

### web
- Prisma: `User.displayName String?` (миграция); переносит `projectUser`. `modules/admin/schema.gen.ts` — обновить (перечисляет колонки проекции).
- `CurrentUser`, `getCurrentUser` (`session.ts`), `StepUser` (`_shell/auth.ts`), `DesktopUser` (`DesktopShell.tsx`) получают `displayName`.
- `modules/identity`:
  - `setOwnDisplayName(user, name)` — обёртка над `SetDisplayName` (ключ идемпотентности — в модуле), проецирует ответ;
  - `nameOf(user)` — **имя для обращения**: `displayName` → `firstName(fullName)` (нынешнее правило: второе слово при ровно трёх словах) → `null`;
  - инициалы в шапке — функция `initialsOf(user)` в `AvatarMenu.tsx` (имя `monogramOf` занято kit): общий `monogramOf(fullName)`, если ФИО есть (две буквы, как сейчас), иначе `monogramOf(displayName)`;
  - `needsName(user)`: не сотрудник и нет ни `displayName`, ни `fullName`.
- Двойник `test/stubs/identity.ts`: `display_name` у хранимого пользователя и в `User`, метод `setDisplayName`.

## 5. Порядок шагов входа

- `barrierFor` / `pendingOnboarding` / `SEQUENCE` (`_shell/auth.ts`, `_shell/onboarding.ts`): `consent` → `name`. Шаг почты **убирается** из барьера; `needsEmail` больше не барьер.
- «Шаг N из 2». Мастер, выбравший «Я мастер», после имени попадает в анкету мастера (как сейчас после почты).
- **Экран имени — по адресу `/welcome`** (на него ведут закладки и `next`): заголовок «Как к вам обращаться?», одно поле «Имя», кнопка «Продолжить»; без пояснений и подсказок под полем; ошибка — у поля. Действие `nameAction`: `requireUser` → `setOwnDisplayName` → `forgetRole()` (выбор «Я мастер» забывается здесь, кроме `becomingMaster` — логика переезжает из `email/actions.ts`, где сейчас последний шаг входа) → `shellChanged()` → `nextStepFor` по пользователю, дополненному `displayName` (как `introduceAction` дополняет ФИО).
- Смена имени из профиля: `/welcome?change=1` — тот же экран в обычной оболочке, с «Назад» в «Мои данные», без «Шаг N из 2»; после сохранения — возврат в «Мои данные».
- `/email` **больше не шаг входа**:
  - убирается из `ONBOARDING_SCREENS` (`_shell/paths.ts`) и из `SEQUENCE`;
  - любой заход на `/email` (первый ввод или смена) — обычная оболочка, «Назад» туда, откуда пришли (`next`, по умолчанию «Контакты» профиля), без «Шаг N из M»: режим, который сейчас у `?change=1`, становится единственным;
  - после подтверждения — возврат в `next` (проверенный `safeNext`) или в «Контакты» с тостом: какой — решает действие подтверждения по `user.emailVerified` **до** подтверждения (ссылка «Добавить» в «Контактах» сейчас всегда передаёт `change=1`, по параметру не отличить): не было подтверждённой — «Почта подтверждена» (`?email=verified`), была — «Почта изменена» (как сейчас).
- Удаляются (вместе с их тестами или переписыванием тестов): `requireUserPage`, `requireIntroduced`, `introductionHref`, `INTRODUCTION_PATH`, `needsIntroduction` (`modules/identity`), `recordOwnIdentity` и `introduceAction` (`welcome/`), тексты `welcome.explain`, `welcome.lead`, `welcome.fullName`, `welcome.iin` (ошибки ФИО/ИИН переезжают в блок предложения, п. 10). Тесты: `introduction.int.test.ts` (удалить), `roles.int.test.ts:123-135` и `session.int.test.ts:241-306` (переписать под `needsName` или удалить проверки `requireUserPage`).

## 6. Где показывается имя

- Приветствие на домашних экранах покупателя и мастера: `nameOf(user)` вместо `firstName(fullName)`.
- Шапка: монограмма — п. 4.
- Профиль: строка имени (`profile-view.ts`) — `nameOf(user) ?? user.fullName ?? «Имя не указано»` (прежние люди с ФИО из двух слов видят ФИО, как сейчас).
- «Мои данные» (`profile/data`): строка «Имя» с действием «Изменить» → `/welcome?change=1`; строки «ФИО» и «ИИН» — как сейчас, пустые — «Не указаны — понадобятся для договора».
- Оператор: показывать `fullName ?? displayName ?? «не указано»`. В выборках Prisma добавить `displayName`: `modules/operator/requests.ts`, `modules/operator/deals.ts`, `modules/operator/disputes.ts`. Очередь отзывов согласий (`modules/identity/consent.ts`) берёт людей из ответа identity (`Person`), где имени нет: `displayName` дочитывается из проекции `db.user` по `userId` одним запросом (proto `ListConsentRevocations` не меняется). Очередь KYC не меняется: у мастера-ТОО ФИО может быть `null`, экран `operator/kyc/page.tsx` уже показывает «ФИО не указано».
- Маскировка имён в публичных текстах (`companies/mask.ts`): маскировать и `displayName`, не только ФИО.
- Юридические места имя **не** используют: договор, акт, подпись, реестр, публичная подпись отзыва (`publicSignatureOf`) — только `fullName`.

## 7. ФИО и ИИН покупателя — до заключения оферты

### 7.1 Какие действия
Сделку создают ровно два места: `acceptPrice` (`modules/requests/negotiation.ts`) и `agreeToContract` (`modules/requests/measurements.ts`, флаг `preContractFlows`). Действия покупателя, после которых оферта может стать обязательной:
1. **принять цену мастера** — `acceptPriceAction` (`requests/[id]/offers/[offerId]/actions.ts`) → `acceptPrice`;
2. **предложить свою цену** — `proposePriceAction` → `proposePrice`: её может принять мастер, и сделка создастся без участия покупателя;
3. **согласиться на договор после замера** — `agreeToOfferAction` (`requests/[id]/actions.ts`) → `agreeToContract` (под флагом).

`chooseOffer` сделку не создаёт — ФИО/ИИН на выборе мастера **не** спрашиваются.

### 7.2 Сервер
- **`agreeToContract`** уже содержит нужный порядок (`contractStep` чтением, `recordPersonIdentity`, `requirePersonIdentity` в транзакции — `measurements.ts:202-214`). Одна правка: `recordPersonIdentity` вызывается **только если пришёл `identity`**; без него отказ даёт `requirePersonIdentity` в транзакции (п. 7.4).
- **`acceptPrice` и `proposePrice`** получают необязательный `identity: {fullName, iin}` и тот же порядок, что у `agreeToContract`: (а) проверка чтением, что действие пройдёт — **две функции шага по образцу `contractStep`**, каждую зовут и проверка чтением (`db`), и транзакция (`tx`), состав нынешних проверок переносится без изменений: `proposeStep(db | tx, user, { offerId, amountKzt })` — `partyOf`, `requireLive`, `waitAnswer`, `sameAmount` и прочие нынешние проверки `proposePrice`; `acceptStep(db | tx, user, { proposalId })` — `loadProposal`, `requireLive`, `ownProposal`, переходы предложения, заявки и отклика, как сейчас в `acceptPrice`. Проверка личности идёт **после** всех нынешних проверок шага (тесты на прежние отказы ждут прежних ошибок); (б) **только при `party === "CLIENT"`**: если у покупателя нет ФИО/ИИН и пришли поля `fullName`/`iin` — `recordPersonIdentity` (идемпотентно; запись необратима, поэтому только после (а)). Поля ФИО/ИИН от мастера — отказ `VALIDATION` без записи; (в) транзакция действия.
- **Одна проверка в транзакции `acceptPrice`** — для любой стороны, **сразу после `acceptStep(tx)`** (то есть после всех прежних проверок, включая `ownProposal`), до записей и до `createDeal`: `requirePersonIdentity(tx, offer.request.clientId)`. Отказ зависит от стороны (п. 7.4): покупателю — `IDENTITY_REQUIRED`; мастеру — `CLIENT_IDENTITY_MISSING`. Уведомления покупателю нет: после изменения цену без данных покупатель предложить не может (`proposePrice` требует их, а до изменения их требовал барьер входа), поэтому этот отказ — только защита.
- **`proposePrice`**: в транзакции **сразу после `proposeStep(tx)`**, до записей, только при `party === "CLIENT"` — та же проверка, отказ `IDENTITY_REQUIRED`.
- `requirePersonIdentity(tx, userId, refusal)` получает параметр отказа `{ code, reason, message, fieldErrors? }` (п. 7.4).
- `recordPersonIdentity(user, input: PersonIdentity)` — вход обязательный (ветка «не передано» удаляется: функцию зовут только при пришедших полях); тест `person-identity.int.test.ts` с вызовом без входа удалить.
- **Схемы действий — плоские** (иначе `z.flattenError` в `platform/validation.ts` сложит ошибки вложенного объекта под ключ `identity`, и поле их не покажет; `useActionForm` собирает плоский объект, схемы — `strictObject`): `acceptSchema`, `proposeSchema` (`offers/[offerId]/_parts/schema.ts`) и схема `agreeToOfferAction` получают необязательные `fullName` и `iin` (оба или ни одного; **исключение** — у покупателя ФИО уже записано, ИИН нет: приходит только `iin`, обработчик берёт `fullName` из `user.fullName`, потому что `RecordPerson` без ФИО отвечает `full_name_invalid`; ошибка refine «оба или ни одного» — к полю, которого не хватает): `fullName` — `trim`, 1–120, пусто — «Укажите ФИО полностью»; `iin` — пробелы убираются, пусто — «Укажите ИИН», не 12 цифр — текст `iinInvalid`. Объект `identity` для модуля собирает обработчик действия. Модульная схема `clientIdentity` (`modules/requests/schema.ts`) приводится к тем же правилам (сейчас у ИИН только `trim().max(20)`). Контрольную сумму и дату ИИН проверяет identity. ИИН не пишется в журнал и не возвращается в ответе.
- `agreeToOfferAction`: собственная плоская `agreeSchema` получает `fullName?`/`iin?` (как выше) и собирает `identity` для `agreeToContract`.
- Двойной клик и повтор: запись личности идемпотентна (тот же ИИН — тот же ответ), действие — как сейчас (условные обновления).

### 7.3 Экран
- **«Принять цену»** (`OfferActions.tsx`, `AcceptButton`): у покупателя **с** ФИО/ИИН — как сейчас (`ConfirmDialog`). У покупателя **без** них `AcceptButton` рисует `Sheet` (телефон) / `Dialog` (компьютер) с формой на `useActionForm` по образцу `ProposeForm`: цена и сумма к оплате (как в нынешнем подтверждении), поля «ФИО полностью» (`TextField`) и «ИИН» (`IinField`), строка «Нужны для договора. Мастер увидит их только в договоре», кнопка «Принять цену». Фокус при открытии — на первом поле. `ConfirmDialog` не меняется.
- **«Предложить цену»** (`ProposeForm`): у покупателя без ФИО/ИИН под суммой — те же два поля и строка; кнопка — та же.
- Какие поля показывать, решает страница по `user.fullName && user.iinLast4` (флаг `hasIdentity` в `OfferActions`); ответ `IDENTITY_REQUIRED` — по п. 7.4(2).
- **Согласие на договор после замера** (`requests/[id]/_parts/PreSteps.tsx`, `AgreeButton`, флаг): страница передаёт `device` и `hasIdentity` через `PreContract.tsx` в `AgreeButton`; без ФИО/ИИН кнопка в доке открывает `Sheet`/`Dialog` с той же формой (два поля, строка, кнопка «Согласиться»); с данными — как сейчас.
- Если ФИО уже записано, а ИИН нет (identity при записи ФИО не меняет, только дополняет ИИН), форма показывает только поле ИИН, а ФИО — текстом над ним.
- Ошибки — у полей; введённое остаётся при ошибке; полный ИИН не уходит в адрес и хранилище браузера.
- **Запасного листа на экране подписи нет:** по п. 7.2 сделка без данных покупателя не создаётся. Ошибка `signerIinMissing` остаётся как защита.

### 7.4 Ошибки: от модуля до поля (один договор для всех действий)

`ActionResult` отдаёт экрану только `code`, `error`, `fieldErrors` (`platform/action.ts`), поэтому **всё, что экран должен показать у полей ФИО/ИИН, приходит как `fieldErrors`**, а обёртки действий такие ошибки не трогают.

1. **`recordPersonIdentity`** (`modules/identity/person-identity.ts`) переводит каждый отказ identity в `AppError` с `fieldErrors` — через `retriedOnce` с переопределениями:
   - формат ФИО (`full_name_invalid`) → `fieldErrors.fullName`;
   - формат ИИН (`iin_invalid`), `iin_taken`, `person_already_recorded` → `fieldErrors.iin`;
   - лимит (`person_too_many_attempts`) → `RATE_LIMITED` с `fieldErrors.iin`.
   Тексты — в существующем блоке модуля `ru.identity.clientIdentity` (`i18n/ru/identity.ts`; нужен и предложению, и анкете мастера). Итог:

   | Ключ | Текст | Кто использует | Изменение |
   |---|---|---|---|
   | `title`, `fullName`, `iin` | как сейчас | подписи полей в формах п. 7.3 | — |
   | `lead` | «Нужны для договора. Мастер увидит их только в договоре» | строка в формах п. 7.3 | текст меняется |
   | `required` | «Укажите ФИО и ИИН для договора» | общий текст `IDENTITY_REQUIRED`, тост в ветках без формы | — |
   | `fullNameRequired` | «Укажите ФИО» | refine «оба или ни одного», `IDENTITY_REQUIRED` | новый (из `welcome.errors.fullNameRequired`) |
   | `iinRequired` | «Укажите ИИН» | то же; анкета мастера (`ownIin`) | новый (из `welcome.errors.iinRequired`) |
   | `fullNameInvalid` | как сейчас | `full_name_invalid` | — |
   | `iinInvalid` | как сейчас | `iin_invalid`, zod «не 12 цифр» | — |
   | `iinTaken` | «Этот ИИН уже указан в другом профиле. Если это ваш ИИН, мы поможем.» | `iin_taken`; под полем ссылка `supportLink`, когда текст ошибки равен `iinTaken` | текст меняется на нынешний v2 (`welcome.errors.iinTaken`) |
   | `supportLink` | «Написать в поддержку» | ссылка под полем | новый (из `welcome.errors.supportLink`) |
   | `tooMany` | как сейчас | `person_too_many_attempts` | — |
   | `alreadySet` | как сейчас | `person_already_recorded` | — |

   Блок `app.onboarding.welcome.errors` удаляется вместе с экраном знакомства (п. 5); `byCode` в `remote-errors.ts` для этих кодов больше не используется — `recordPersonIdentity` строит ошибки сам (п. 7.4(1)).
   Для **всех пяти** кодов (включая `full_name_invalid` и `iin_invalid`, которые сейчас идут через `byCode`) `recordPersonIdentity` строит ошибку сам: `new AppError(code, text, { fieldErrors, source: "person" })` — код ответа (VALIDATION / CONFLICT / RATE_LIMITED) сохраняется (`fail.rateLimited` не принимает `details`, поэтому `new AppError` напрямую).
2. **`IDENTITY_REQUIRED`** (покупатель без данных): `requirePersonIdentity` бросает `VALIDATION` с текстом `clientIdentity.required`, `fieldErrors: { fullName: fullNameRequired, iin: iinRequired }` (при уже записанном ФИО — только `iin`), `details.reason = "IDENTITY_REQUIRED"`, `details.source = "person"`. Форма с полями показывает ошибки у полей; форма без полей (страница считала данные записанными) раскрывает поля, когда видит эти ключи в `fieldErrors`. Ветки без формы — `ConfirmDialog` у «Принять цену» и `AgreeButton` у согласия на договор (покупатель с данными) — могут получить этот отказ только при гонке: тост с текстом `required` и `router.refresh()` (так уже делает `useSettle`), страница перерисуется с формой.
3. **`CLIENT_IDENTITY_MISSING`** (мастер принимает цену покупателя без данных): `CONFLICT` с `details.reason = "CLIENT_IDENTITY_MISSING"` и текстом «Покупатель ещё не указал данные для договора».
4. **Общий пропуск в обёртках.** Ошибки личности помечаются: `recordPersonIdentity` и `requirePersonIdentity` ставят `details.source = "person"`. В `modules/identity` — функция `isPersonError(e)`: `AppError` с `details.source === "person"`. Ошибки `RegisterParty` (у них тоже `fieldErrors.fullName`/`iin` из `remote-errors.ts`) **не** помечены и идут нынешним путём. **Первой строкой** в каждой обёртке ошибок — `if (isPersonError(e)) throw e`:
   - `acceptPriceAction` (до поиска сделки и «экран устарел»);
   - `proposePriceAction` (до переноса VALIDATION к полю суммы);
   - `preFailure` (`requests/[id]/_parts/pre-failure.ts`): `agreeToOfferAction` обёрнут в `step`, и `preFailure` идёт после внутреннего `catch`, поэтому пропуск ставится в самом `preFailure`;
   - `v2Failure` (`register/executor/_parts/errors.ts`) — до разбора по тексту; сюда помеченные ошибки приходят уже с ключами анкеты (`ownIin`, `legalName`, `ownerName` — перенос в `registerExecutor`, п. 8); нынешний разбор ошибок `RegisterParty` не меняется, тест `register/executor/_parts/steps.test.ts:129-134` остаётся зелёным;
   - действие мастера `executor/requests/[id]/actions.ts`: первой строкой — `details.reason === "CLIENT_IDENTITY_MISSING"` → ошибка с её текстом как есть; дальше нынешние ветки.
5. **Плашка и поля.** Если в ответе есть `fieldErrors.fullName` или `fieldErrors.iin`, общая плашка ошибки формы не показывается (как сейчас у `ProposeForm` при `fieldErrors.amount`) — ошибки только у полей.
6. **`display_name_invalid`** — новый код в `IdentityErrorCode` и в `switch` `remote-errors.ts` → `VALIDATION` с `fieldErrors.name`.

## 8. ИИН и почта мастера — в анкете мастера

- **ФИО второй раз не спрашивается.** У самозанятого ФИО — это его наименование (`legalName`), у ИП — `ownerName`: оба уже вводятся на шаге `name`. Для записи личности ФИО берётся отсюда.
- **Новое поле — только «Ваш ИИН (12 цифр)» (`ownIin`)** на шаге `name`, для самозанятого и ИП, если ИИН личности ещё не записан. Если записан — как сейчас: последние 4 цифры в итоге, без поля. ТОО — как сейчас (поля директора); собственный ИИН мастера для ТОО не нужен.
- Правки анкеты: `STEP_FIELDS` (шаг `name` получает `ownIin`); обязательность `ownIin` зависит от пользователя: `nameIssues`, `stepIssues` и `firstInvalidStep` (`_parts/schema.ts`) получают параметр `needsOwnIin` — на клиенте его считает страница (`user.iinLast4` и форма), а **в схеме действия** (`answersSchema.superRefine`, выполняется до `requireUser`) `needsOwnIin = false`: там формат `ownIin` проверяется, только если поле не пустое, а обязательность — в модуле (ниже); `ownIin` добавляется в тип `Answers`, `initialAnswers` и `moduleInput`; в схеме модуля (`registration-schema.ts`) `ownIin` необязателен, пробелы убираются, если не пуст — 12 цифр и `isValidIin`; `schema.test.ts` сверяет обе схемы; строка `ownIin` в `summaryRows` (последние 4 цифры); `ownIin` — в `SECRET_FIELDS` (не хранится в браузере). `prefillSigner` не меняется. `schema.test.ts` сверяет обе схемы — обновить.
- `executorRegistrationSchema` и `answersSchema` получают необязательный `ownIin`.
- **Почта.** На шаге проверки (`step=check`) — строка «Почта»: подтверждённый адрес; если почты нет — «Не указана», и **главная кнопка шага — «Добавить почту»** (→ `/email?next=/register/executor?step=check`) вместо «Отправить»; после подтверждения человек возвращается на шаг проверки (анкета без ИИН восстанавливается из хранилища вкладки, `ownIin` вводится заново — как сейчас ИИН директора после перезагрузки).
- **Сервер** — модуль `registerExecutor` (`modules/identity/registration.ts`), действие `registerMasterAction`, порядок:
  1. `assertCanSubmit` (как сейчас);
  2. **проверки до лимита** (чтобы не тратить попытки): нет подтверждённой почты — `VALIDATION`, `details.reason = "EMAIL_REQUIRED"`, текст `ru.identity.registration.errors.emailRequired` («Подтвердите почту»), в `v2Failure` — своя строка; у самозанятого или ИП нет ИИН личности и не пришёл `ownIin` — `VALIDATION` с `fieldErrors.ownIin` «Укажите ИИН» (`details.source = "person"`);
  3. лимит (как сейчас);
  4. **запись личности** — если у пользователя нет ИИН и пришёл `ownIin`: `recordPersonIdentity({ fullName: input.signer.fullName, iin: ownIin })` (после `transform` схемы модуля ФИО самозанятого и владельца ИП лежит в `signer.fullName`); ошибки RecordPerson приходят с `fieldErrors.iin`/`fullName` (п. 7.4(1)) и **здесь, в месте вызова**, переносятся на ключи `ownIin` и `legalName` (самозанятый) / `ownerName` (ИП) с теми же текстами, метка `details.source = "person"` сохраняется; `v2Failure` их пропускает (п. 7.4(4)).
  5. `grantRole`, `registerParty` (как сейчас; ИИН берётся из личности).
- Оператор, добавляющий мастера (`ProvisionExecutor`), — без изменений.

## 9. Почта покупателя

- Барьера нет. «Контакты» профиля: строка «Почта» — адрес или «Не указана» + «Добавить» → `/email`.
- Копия подписанного акта уходит, если почта есть (как сейчас). После подписи акта у человека без почты — одна строка «Пришлём копию акта на почту» со ссылкой «Добавить почту». Блокировки нет.

## 10. Тексты (`ru`)

- `app.onboarding.welcome` → экран имени: «Как к вам обращаться?», «Имя», «Продолжить»; ошибки «Напишите имя», «Имя — от 1 до 60 символов, с буквами» (`display_name_invalid`).
- `app.onboarding.step`: «Шаг N из 2».
- Предложение и согласие на договор: строка «Нужны для договора. Мастер увидит их только в договоре», подписи полей, ошибки (перенос из `welcome.errors`); мастеру — «Покупатель ещё не указал данные для договора».
- Профиль «Контакты»: тост «Почта подтверждена».
- Анкета мастера: «Ваш ИИН (12 цифр)», строка «Почта», «Не указана», кнопка «Добавить почту».
- Профиль: «Имя», «Изменить», «Не указаны — понадобятся для договора».
- `onboarding.consent.explain.body` и текст согласия — без изменений.
- Тест запрещённых слов, тест бренда — зелёные.

## 11. Затронутые части

| Часть | Изменение |
|---|---|
| `proto/senim/identity/v1` | `display_name` в `User`; `SetDisplayName`; коды; `gen/go` — `buf generate` |
| `services/identity` | миграция `users.display_name`, `SetDisplayName` (+ outbox), `userProto`, `SeedUsers`, политика вызывающих, sqlc |
| `apps/web` Prisma | `User.displayName` (миграция), `projectUser`; `admin/schema.gen.ts` |
| `modules/identity` | `setOwnDisplayName`, `nameOf`, `needsName`, `isPersonError`, тексты `ru.identity.clientIdentity`, `recordPersonIdentity` с `fieldErrors`, `remote-errors.ts` (`display_name_invalid`); удалить `requireUserPage`/`requireIntroduced`/`introductionHref`/`needsIntroduction`; `requirePersonIdentity` с параметром отказа; `registerExecutor` (почта, личность); сид; двойник `test/stubs/identity.ts` |
| `_shell` | `auth.ts` (`barrierFor`, `StepUser`), `onboarding.ts` (`SEQUENCE`), `paths.ts` (`ONBOARDING_SCREENS`) |
| `welcome/` | экран имени, `nameAction`, режим `?change=1` |
| `email/` | только обычная оболочка, возврат в `next`/«Контакты» |
| `modules/requests` | `acceptStep`/`proposeStep`, `acceptPrice`/`proposePrice` — п. 7.2; `agreeToContract` — `recordPersonIdentity` только при пришедшем `identity`; `clientIdentity` в `schema.ts` |
| `requests/[id]/offers/[offerId]` | `OfferActions.tsx` (форма принятия без данных, поля в `ProposeForm`), `_parts/schema.ts` (плоские `fullName?`/`iin?`), `acceptPriceAction`/`proposePriceAction` — сборка `identity` и пропуск `isPersonError`, `page.tsx` (флаг `hasIdentity`) |
| `executor/requests/[id]/actions.ts` | разбор `CLIENT_IDENTITY_MISSING` до нынешних обёрток |
| `requests/[id]` | `agreeToOfferAction` — своя плоская `agreeSchema` с `fullName?`/`iin?`, сборка `identity`; `_parts/pre-failure.ts` — пропуск `isPersonError` первой строкой; `PreContract.tsx` → `PreSteps.tsx` (`device`, `hasIdentity`) — форма согласия без данных |
| `register/executor` | поле `ownIin`, `STEP_FIELDS`, `nameIssues`, `summaryRows`, `SECRET_FIELDS`, строка и кнопка почты, схемы |
| `modules/identity/registration.ts` | почта до лимита, запись личности, ошибки к `ownIin` |
| `_home`, `AvatarMenu`/`DesktopShell`, профиль, `companies/mask.ts` | `nameOf`, `initialsOf` |
| `src/seed/data.ts`, `modules/identity/seed.ts` | явное `displayName` |
| `modules/operator/{requests,deals,disputes}.ts`, `identity/consent.ts` | `displayName` в выборках (consent — из проекции по `userId`) |
| docs | ADR-018 (это решение; ссылки из ADR-013 и ADR-014:68), раздел 8 спеки редизайна, `docs/design/v3/rules.md:71` |

## 12. Тесты

- **Go (identity, реальная БД):** `SetDisplayName` — успех, повтор по ключу, чужой ключ, неверное имя, смена имени, то же имя без аудита, сотрудник — `role_forbidden`, событие в outbox в той же транзакции; `User.display_name` в ответах входа; `SeedUsers` пишет имя; `caller_policy_test.go` покрывает новый метод.
- **web unit:** `needsName`, `nameOf`, `initialsOf`, `isPersonError`, `stepIssues` с `needsOwnIin`, `barrierFor` (согласие → имя → дом / анкета мастера; почты нет), «Шаг N из 2», `SECRET_FIELDS`.
- **web int:** ошибка zod у поля `iin` (не 12 цифр) приходит в `fieldErrors.iin`, не в `fieldErrors.identity`; ФИО/ИИН от мастера в `acceptPrice` — отказ без записи; прежние отказы `proposePrice`/`acceptPrice` (`waitAnswer`, `sameAmount`, `ownProposal`) приходят раньше проверки личности; `CLIENT_IDENTITY_MISSING` — тест строит предложение цены покупателя прямой вставкой в БД (через `proposePrice` это состояние не получить); ошибки `RegisterParty` в анкете — как раньше (`steps.test.ts:129-134`); обёртки (`acceptPriceAction`, `proposePriceAction`, `agreeToOfferAction`, `registerMasterAction`) отдают ошибки identity у полей ФИО/ИИН, а не «экран устарел» / у суммы / у `directorIin`; `nameAction` (и `?change=1`); `acceptPrice`/`proposePrice`/`agreeToContract` покупателя без ФИО/ИИН — `IDENTITY_REQUIRED`, с `identity` — запись и действие; запись не происходит, если действие не пройдёт (мёртвое предложение); мастер принимает цену покупателя без данных — `CLIENT_IDENTITY_MISSING`, сделки нет, мастер видит свой текст (не «экран устарел»); ошибки identity в `proposePriceAction` — у полей ФИО/ИИН, не у суммы; двойной клик — одна сделка; анкета мастера без почты — `EMAIL_REQUIRED` и попытка лимита не потрачена; без ИИН личности — запись (ФИО из `legalName`/`ownerName`) и `RegisterParty`; `iin_taken` — у поля `ownIin`, не у `directorIin`; `nameAction` забывает выбор роли, кроме `becomingMaster`; первый ввод почты — тост «Почта подтверждена».
- **e2e (`apps/web/e2e-v2`):** переписываются `support.ts` (`ONBOARDING_STEPS`: согласие → имя; `passOnboarding`), `onboarding.spec.ts`, `email.spec.ts`, `master-register.spec.ts` (ИИН и почта в анкете), `buyer-offer`, `buyer-sign-pay`, `buyer-deal`, `buyer-request.spec.ts`, `buyer-profile.spec.ts` (у нового покупателя ФИО/ИИН «Не указаны»), `flows/deal.spec.ts`, `flows/negotiation.spec.ts` (покупатель вводит ФИО/ИИН при принятии или предложении цены). Исполнитель проверяет `grep -rl welcome apps/web/e2e-v2` и правит все совпадения.
- **int, которые сравнивают меняемые тексты:** `modules/requests/client-identity.int.test.ts` (`clientIdentity.iinTaken`, `tooMany`).
- **int, которые используют удаляемое** (`recordOwnIdentity`, `needsIntroduction`, `requireUserPage`): `introduction.int.test.ts`, `person-identity.int.test.ts`, `register/executor/actions.int.test.ts`, `email/actions.int.test.ts`, `welcome/actions.int.test.ts`, `roles.int.test.ts`, `session.int.test.ts` — переписать или удалить проверки; полный список — `grep` по этим именам.
- Тест запрещённых слов, тест бренда, тест кодировки.

## 13. Порядок работ (для плана)

1. identity: proto, миграция, `SetDisplayName`, `User.display_name`, сид, тесты Go; пересборка образа identity стенда.
2. web: Prisma и проекция, модуль identity (`nameOf`, `needsName`, удаление старого), барьер и экран имени, `/email` вне входа, показ имени.
3. web: ФИО/ИИН покупателя — сервер (п. 7.2) и шторки (п. 7.3).
4. web: анкета мастера (ФИО/ИИН, почта).
5. e2e и документы.

Каждый этап — отдельные коммиты; DoD из `CLAUDE.md`.

## 14. Решения автора

- ФИО/ИИН требуются уже при «Предложить свою цену» (п. 7.1.2): иначе мастер может заключить оферту без данных покупателя. Плюс одна проверка в `acceptPrice` для любой стороны.
- Имя — в `users`, не в `persons`: приходит при каждом входе без join.
- Имя сотрудникам не задаётся и не спрашивается.
- Почта мастера — условие отправки анкеты, а не барьер кабинета: мастера, зарегистрированные раньше без почты, видят пометку в профиле и в реестре оператора (как сейчас).
- Запасной лист на подписи не делаем — правило закреплено в создании сделки.
