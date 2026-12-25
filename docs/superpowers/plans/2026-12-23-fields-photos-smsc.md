# Поля, фото, SMSC и правки удобства — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** свой календарь и списки вместо браузерных, единый набор фото, коды входа и важные события по SMS через SMSC.kz,
правки удобства по итогам прогона четырьмя персонами.

**Architecture:** `Select` и `DateField` — кнопка и окно поверх нативного элемента, который остаётся источником значения для
формы. Фото — манифест и один скрипт обработки. Код входа отправляет `identity` вне транзакции, события — `web`; ключ SMSC
вводит владелец в `stand.vars`. Надёжность (часть E) и правки удобства (часть D) — пакеты с непересекающимися файлами.

**Tech Stack:** Next.js 16.4, React 19.3, Tailwind 4, radix-ui 1.8, vaul, vitest 5, Playwright 1.64; Go 1.27 (`services/identity`,
`tools/standinit`), sqlc, buf; POSIX sh и docker compose (`deploy/vps`).

**Spec:** `docs/superpowers/specs/2026-12-23-fields-photos-smsc-design.md` (редакция 3 и новее), разделы обозначены «§N». Находки
персон: nb — новый покупатель, db — покупатель в сделке, ms — мастер, op — оператор; таблица всех — в отчёте
`docs/ux/2026-12-23-usability-and-quality.md`. Исполнитель задачи получает её бриф: полный текст находок пакета с причиной, файлами и
советом проверяющего; где бриф расходится со спекой, верна спека.

## Global Constraints

- `CLAUDE.md` корня и `apps/web`, `apps/web/SKILL.md`, `apps/web/AGENTS.md` обязательны. Главное для этого плана:
  - тексты — только русские и только из `ru`; клиентский код импортирует листовой модуль `@/i18n/ru/<зона>`; кириллицы в разметке нет;
  - компоненты экранов — только из `@/kit`; адреса — через `to()`; произвольных значений Tailwind и запросов по ширине нет
    (`desktop:` и `mobile:`), вес не выше 600; сторожа — `src/kit/guards.test.ts`;
  - без `any`, без `console.log` и `fmt.Println`; `@ts-expect-error` — только с описанием;
  - вход сервера: схема, затем `requireUser`; состояние меняется в `transaction()` с `recordAudit()`; конкурентный переход — условный
    `UPDATE` с проверкой числа строк.
- Не меняются: модель денег (6 % с мастера), статусы сделки и заявки, роли и права, текст и версия согласия, схема базы.
- В интерфейсе покупателя и мастера нет слов «комиссия», «эскроу», «демо», «тестовый». Название — из `brand.ts`.
- Перед кодом: правка клиентского HTML и CSS — образцы платформы (`modern-web-guidance`), библиотека — документация Context7,
  Next.js — `apps/web/node_modules/next/dist/docs/`.
- TDD: сначала падающий тест на поведение, затем код. Комментарий — только там, где код не объясняет «почему».
- Ключ, код и номер не попадают в журнал, ошибку, адрес и трассировку. Поле журнала с кодом ошибки SMSC — `smsc_error`.
- Настоящих SMS никто не отправляет; к `smsc.kz` из тестов и из этой машины не обращаемся (только `httptest` и подставной `fetch`).
- Базы: web — `senim_v2web_test` и её копии `senim_v2web_test_a…_e` на `localhost:5442`, e2e — `senim_v2web_e2e`; базы `senim`, `senim_test`,
  `senim_e2e` не трогать, `npm run db:up` не запускать. Порты 3000, 3100, 5440, 5442, 8180, 5452 заняты.
- Исполнители работают в общем дереве: правят только файлы своей задачи, не делают `git commit`, `stash`, `checkout`, `reset`, не
  ставят пакеты, не запускают весь набор тестов и не оставляют серверов. Нужен чужой файл — пишут об этом в отчёте.
- Проверки задачи: web — `npx vitest run --project unit <файлы>` (и `--project integration <файл>` на своей базе), `npx eslint <файлы>`,
  `npx tsc --noEmit`; Go — `go vet`, `go test` своего пакета, `go tool golangci-lint run ./<пакет>/...`. Каждая команда web начинается с
  `cd /d/senim-platform && cd apps/web &&`: из каталога со строчной `d:` vitest падает целиком («no tests»), это не ошибка кода.
- Хуки запрещают команды и пути с подстрокой «точка + env».
- Коммиты делает основная сессия — по одному на задачу: Conventional Commits, «почему / что / как проверено», трейлер
  `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`; LF, UTF-8.

## Rulings (решения, принятые при планировании)

- R1. Ядро полей и `CityField` — одна задача (общее окно `picker.tsx`), места вызова — отдельная, после неё: так типы проверяются
  по готовому API.
- R2. `PhotoChoice.tsx` целиком правит задача «Фото» (первый ряд и ошибка под заголовком), `RadioGroup` в `fields.tsx` — ядро полей.
- R3. Словарь `src/i18n/ru/app/kit.ts`, перенос дат в `platform/astana.ts` и `axe-core` в `devDependencies` — Task 0: иначе две задачи
  правят одни файлы одновременно.
- R4. Засеянный номер на стенде с `smsc` определяется чтением `users.seeded` до лимитов; в prod этого чтения нет. Ответ и так
  отличается только на стенде (код на экране), поэтому сведений о людях он не раскрывает.
- R5. `idem.Forget` — новая функция `pkg/idem`, а не SQL в `identity`: таблица ключей принадлежит пакету.
- R6. Клиент SMSC в `web` — на `fetch`: сбой до отправки узнаётся по коду причины из списка §4.3 «Время»; всё прочее — «неясно». Срок
  запроса 15 с больше срока соединения undici (10 с), поэтому «не соединились» не превращается в «неясно».
- R7. Правки удобства не меняют проверенных e2e-сценариев по смыслу: где текст кнопки меняется, меняется ожидание в том же файле.
- R8. Часть E — отдельные задачи (14–17), а не довески к чужим: у них свои тесты и свой коммит, любую можно отменить одним `revert`.
- R9. Формы с фото (Task 16) — после Task 3 и до Task 8–12: восемь форм принадлежат разным пакетам D, править их один раз дешевле.
- R10. Незакрытые находки безопасности в открытый репозиторий не попадают: владелец получает их отдельно.
- R11. Общее для пакетов D пишет основная сессия до них («Шаг 0»): правило цены мастера, чья позиция ждётся в споре, центры городов.
  Без этого ревью плана ставило пакетам 6,5 — трое писали бы одно правило порознь.
- R12. `successfulDeals` не вводится: `completedDeals` карточки мастера заполняется из `executorStats().successful`. Экраны и тесты поле
  не переименовывают, а число становится верным. Цена ошибки — одна строка в `publicExecutorView`.
- R13. Права на закрытие чата — как в модуле (только оператор, без кода 2FA): действие не денежное, а Global Constraints запрещают
  менять роли.
- R14. Файлы дизайн-проекта при «Отправить заново» не копируются: до пяти PDF байтами, а отметку «контактов нет» человек всё равно
  ставит заново.
- R15. Имя и телефон в поиске сделки уходят телом POST: в адресе они попали бы в журналы Envoy.

## Review Focus

1. Дата или список, выбранные через окно, доходят до сервера ровно один раз и снимают ошибку поля; то же после `reset` и до
   гидратации. Task 1, `picker.dom.test.tsx`.
2. Отказ SMSC при повторной отправке: первый код снова действует, человек может сразу нажать ещё раз. Task 5,
   `TestRefusedResendRevivesPreviousCode`.
3. Открытый стенд с `smsc`: засеянному номеру SMS не уходит, лимиты незнакомых номеров — не слабее умолчаний при любых
   `IDENTITY_OTP_*`. Task 5, `TestStandSmscSeededStaysOnScreen`, `TestStandSmscLimitsNotWeaker`.
4. Уже засеянная база: старые `storageKey` открывают новые фото. Task 4, `stand-photos.test.ts` и `providers.test.ts`.
5. Шаг «Комната»: описание и фото переживают «назад», перезагрузку и уход по вкладке, но не всплывают в следующей заявке. Task 8,
   `wizard-memory`.
6. Файл доходит целиком или человек видит отказ: PDF 12 МБ через настоящий HTTP. Task 15, `e2e-v2/upload-size.spec.ts`.
7. Выбор, сделанный до гидратации, не стирается, и `onChange` о нём приходит один раз. Task 1, `picker.dom.test.tsx`.

---

### Task 0: общее для параллельных задач (основная сессия)

**Files:** Modify `apps/web/src/platform/astana.ts`, `apps/web/src/app/(app)/requests/new/{steps.ts,steps.test.ts,WizardPlace.tsx}`,
`apps/web/src/i18n/ru/app/kit.ts`, `apps/web/package.json`, `package-lock.json`; Create `apps/web/src/platform/astana.test.ts` (если нет).

**Interfaces (Produces):**
```ts
// platform/astana.ts — рядом с astanaDate
export function todayAstana(now?: number): string;          // "2026-12-23"; смещение +5 постоянно: в старой tzdata браузера Алматы — +6
export function addDays(from: string, days: number): string; // UTC-арифметика по строке
// i18n/ru/app/kit.ts
kit.select   = { empty: "Не выбрано", … };
kit.calendar = { placeholder: "Выберите дату", prevMonth, nextMonth, today: "Сегодня", clear: "Очистить", months[12] (им. и род. падеж), weekdaysShort[7], weekdays[7] };
kit.cityList = { title: "Город", open: "Показать города", matches: "Подходящие города" };
```
- [ ] Перенести функции и их тесты, поправить импорты; `npx vitest run --project unit src/platform/astana.test.ts "src/app/(app)/requests/new/steps.test.ts"`.
- [ ] `npm install --save-dev axe-core@^4.14.0`: в lock меняется только список зависимостей корня.
- [ ] Коммит `chore(web): общие даты Астаны, тексты календаря и списков`.

### Task 1: ядро полей — `Select`, `DateField`, `CityField` (§2.1–2.4, 2.5 строка nb-1)

**Files:**
- Create: `apps/web/src/kit/{calendar.ts,calendar.test.ts,picker.tsx,picker.dom.test.tsx,Select.tsx,select.dom.test.tsx,DateField.tsx,date-field.dom.test.tsx}`
- Modify: `src/kit/{fields.tsx,CityField.tsx,index.ts,basics.test.tsx,city-field.test.tsx,guards.test.ts}`, `src/app/(app)/ui-kit/page.tsx`,
  `src/modules/requests/{cities.ts,geocoder.ts,cities.test.ts}`, `docs/design/v3/{components.md,rules.md}`

**Interfaces (Produces):**
```ts
// calendar.ts — чистые функции над "YYYY-MM-DD"
export type Month = { year: number; month: number };            // month 1…12
export function parseDay(value: string): string | null;          // строгая проверка, 2027-02-30 → null
export function monthOf(day: string): Month;
export function shiftMonth(m: Month, by: number): Month;
export function monthGrid(m: Month): (string | null)[][];        // 6 недель × 7, понедельник первый, чужие дни — null
export function clampDay(day: string, min?: string, max?: string): string;
export function moveDay(day: string, key: CalendarKey, shift: boolean, min?: string, max?: string): string;
export function formatDay(day: string): string;                  // "15 января 2027"
export function formatDayFull(day: string): string;              // "15 января 2027, пятница"
export function formatMonth(m: Month): string;                   // "Январь 2027"

// picker.tsx — внутреннее, из @/kit не выходит
export function useHydrated(): boolean;
export function writeNative(el: HTMLInputElement | HTMLSelectElement, value: string): void; // сеттер прототипа, затем input и change
export function useNativeValue(ref, initial: string): string;     // useSyncExternalStore: input, change, reset (следующий такт)
export function PickerField(props: PickerFieldProps): ReactNode;   // подпись, кнопка, окно, ошибка; нативный элемент — children
export function PickerList(props: { label; options; value; onPick; autoFocus }): ReactNode; // role=listbox

// Select.tsx, DateField.tsx — §2.2, §2.3 дословно
```
Удалить `Select` и `SelectProps` из `fields.tsx`; `index.ts` экспортирует новые `Select`, `SelectOption`, `SelectProps`, `DateField`, `DateFieldProps`.

**Точные правила окна (компьютер):** `PopoverPrimitive.Root modal={false}`, `Trigger asChild`, своя `Content` шириной поля (`min-w`
≥ 240 px для списка; у календаря — по сетке), вход и выход — `presence`. Фокус на кнопку возвращаем сами в момент закрытия (выбор, Esc,
Tab), `onCloseAutoFocus` всегда `preventDefault()`: иначе возврат сработает после анимации и отнимет фокус у следующего поля. Tab
внутри: `stopPropagation()` (до `FocusScope`), закрыть, фокус на кнопку, `preventDefault` не звать — браузер уйдёт на следующее поле.
Нажатие вне окна фокус не трогает. Это правило Tab — только у списка вариантов (`PickerList`); в календаре Tab ходит по кругу внутри окна
(`FocusScope` делает это сам): «‹», «›», день, «Сегодня», «Очистить».

**Размеры календаря** — §2.3; произвольных значений Tailwind нет: числа — токенами или классами в css kit.

**`CityField`:** проп `autoComplete?: "off" | "address-level2"` (по умолчанию `address-level2`); выбор из подсказок, из полного списка и быстрой
кнопкой — `writeNative` в видимое поле; подсказки — слой под рамкой поля, не слот `after`.

- [ ] **Тесты `calendar.test.ts`** (таблицы): високосный февраль 2028; месяц, начинающийся в воскресенье (август 2027) и в понедельник
  (февраль 2027); 31 января + месяц → 28 февраля; PageUp и Shift+PageUp через границу года; Home и End недели; упор в `min` и `max`;
  `parseDay("2027-2-3")` → `null`; `formatDay("2027-01-15")` → «15 января 2027».
- [ ] **Тесты `picker.dom.test.tsx`:** серверная разметка — видимый нативный элемент с `id`, без кнопки; после гидратации — кнопка
  `combobox` с тем же `id`, нативный — `aria-hidden`, `tabIndex=-1`; фокус переходит с нативного на кнопку; `writeNative` у управляемого и
  неуправляемого поля даёт ровно один `onChange`, значение видно в `FormData`; то же значение — ни одного события; `form.reset()` возвращает
  подпись кнопки; смена `defaultValue` меняет подпись, пока поле не трогали; выбор в нативном элементе до `hydrateRoot` — один `onChange`,
  подпись и `FormData` — выбранное (`Select` и `DateField`, управляемые и нет).
- [ ] **Тесты `select.dom.test.tsx`:** открытие Enter, Пробел, ↓, ↑ и мышью; Home, End, набор «ка» → первая подходящая, сброс через 700 мс;
  отключённая строка пропускается; Esc ничего не меняет и возвращает фокус; Tab закрывает и фокус оказывается на следующем поле;
  `placeholder` — нет пустой строки, `emptyLabel` — есть; ошибка: `aria-invalid`, `aria-describedby`; `data-device="mobile"` — открывается `Sheet`.
- [ ] **Тесты `date-field.dom.test.tsx`:** выбор мышью и клавишами; `min`: вчера — `aria-disabled` и не выбирается, стрелка месяца —
  `aria-disabled`, фокус на ней остаётся; «Сегодня» — по Астане при часах 23:30 UTC 14.01 → 15 января; «Очистить» только у необязательного
  и заполненного; Tab с дня → «Сегодня» → «Очистить», Enter очищает и возвращает фокус на кнопку, Shift+Tab — обратно; сетка — имя
  месяца, `aria-current="date"`, `aria-selected`; заголовок месяца — `aria-live="polite"`.
- [ ] **Тесты `city-field.test.tsx`:** «ко» → Кокшетау, Конаев, Костанай; «шым» → Шымкент, выбор Enter; точное совпадение — списка нет; без
  фокуса и без букв — нет; Esc прячет; стрелка открывает полный список; три быстрые кнопки; выбор любым способом даёт всплывающий
  `input` и один `onChange`; `autocomplete` — из пропа; имя списка — «Подходящие города». `cities.test.ts`: 20 городов, у каждого — центр в моке геокодера, порядок §2.4.
- [ ] **`RadioGroup`:** ошибка — сразу после `legend`; тест порядка в `basics.test.tsx`. Прежние тесты `Select` (`basics.test.tsx`) переписать на
  новый API.
- [ ] **Сторож** (правило 5): в `src/app` и `src/kit` нет `type="date"`, `type="datetime-local"`, `<datalist`, `<select` вне `Select.tsx` и `DateField.tsx`;
  самопроверка на строках-нарушителях.
- [ ] **Витрина и справочник:** `/ui-kit` — пусто, заполнено, ошибка, отключено, `min`; `components.md` — разделы `Select`, `DateField`, `CityField`,
  убраны строки «в kit нет … календаря и выбора даты»; `rules.md` — исключение о ширине ячейки 30–48 px и правило окна выбора.
- [ ] Проверка: `npx vitest run --project unit src/kit src/modules/requests/cities.test.ts`; `npx eslint src/kit src/modules/requests`.
  `tsc` в этой задаче падает только на местах вызова `Select` — их чинит Task 3.

### Task 2: формы, окна, вкладки (§2.1 «Назад», §2.5)

**Files:** Create `src/kit/{close-watcher.ts,close-watcher.dom.test.tsx}`; Modify `src/kit/{Sheet.tsx,Dialog.tsx,overlays.test.tsx,length-logic.ts}` и тест длины,
`src/app/(app)/_shell/{form.ts,form.test.ts,form.dom.test.tsx,TabBar.tsx,shell.test.tsx}` (пути — от `apps/web`).

**Interfaces (Produces):**
```ts
// close-watcher.ts
/** Системная «Назад» Android закрывает окно. Нет CloseWatcher — ничего не делает. */
export function useCloseWatcher(active: boolean, close: () => void): void;
```
- [ ] Тест: подставной `CloseWatcher` в `window` — создаётся при открытии `Sheet` и `Dialog`, `onclose` закрывает окно один раз; `destroy()` при
  обычном закрытии и размонтировании; `dismissible={false}` — не создаётся; конструктор бросил (нет жеста человека) — окно работает.
  `ConfirmDialog` во время действия — `dismissible={false}`, проверить.
- [ ] `clearedByEdit`: последняя ошибка поля снята и `error === ru.common.errors.invalid` → `error: null`; лимит или отказ сервиса остаётся.
  Импорт — листовой модуль словаря.
- [ ] Отказ у группы: фокус — на первом варианте, прокрутка — `fieldset.scrollIntoView({ block: "start" })` с отступом под шапку
  (`scroll-margin` токеном); обычное поле — как сейчас, по центру. DOM-тест на обе ветки.
- [ ] `TabBar.tsx`: `px-2` → `px-0.5`. `length-logic.ts`: целое 1–9 без единицы — метры («3» → 300, «9» → 900, «10» → 10 см, «3 см» → ошибка
  диапазона, как была); таблица тестов.
- [ ] Проверка: `npx vitest run --project unit src/kit "src/app/(app)/_shell"`; `npx eslint` своих файлов.

### Task 3: места вызова полей (§2.6), после Task 1

**Files:** Modify — 14 мест `Select` и 6 дат из §2.6, `executor/requests/[id]/_parts/PreContractSteps.tsx`; их тесты; Create
`e2e-v2/fields.spec.ts`.

**Interfaces (Consumes):** `Select`, `DateField` из Task 1; `todayAstana`, `addDays` из Task 0.

- [ ] Каждое место: дети `<option>` → `options`; пустой вариант — `placeholder`, если это подсказка, `emptyLabel`, если настоящий выбор.
  Обработчики `onChange={(e) => …}` → `onChange(value)`. Лишние обёртки не добавлять.
- [ ] `WizardPlace`: `DateField` с `min={todayAstana()}`, `CityField` с `autoComplete="off"`; быстрые сроки и «Не спешу» пишут дату событием `input`
  (как в §2.4), выбранная дата видна в поле. DOM-тест: отказ «Укажите город» → выбор из списка → ошибки нет; прошедшая дата → «Через
  2 месяца» → ошибки нет.
- [ ] `OperationDecision`: `max` — сегодня; ошибка `bankDocDate` — у поля.
- [ ] Фильтры `operator/audit` и `operator/income` (серверные GET-формы): значение из адреса видно сразу; «Сбросить» очищает и выбранное человеком
  (если мягкая навигация оставляет прежнее значение — `key` формы от параметров); без JS форма работает.
- [ ] `PreContractSteps`: составное поле `DateTimeParts` внутри экрана: дата и время — в своём состоянии, наружу — одна строка или `""`; у обеих
  частей `name="scheduledAt"`; время 08:00–20:00 по 30 минут; строка разбирается как `+05:00`; тесты: выбранная первой дата не исчезает;
  пояс устройства UTC-8 даёт тот же момент.
- [ ] `e2e-v2/fields.spec.ts`: телефон — заявка: «Другое» → список типов в шторке, город по буквам, дата в шторке, проверка на шаге «Проверьте»;
  320 × 640, 360 × 600 и шрифт 200 % (приём `foundation.spec.ts`) — «Сегодня» и стрелки месяца видны, горизонтальной прокрутки нет;
  компьютер — фильтр журнала по датам и «Сбросить»; `/ui-kit` — `axe-core` с открытыми списком и календарём без нарушений.
- [ ] `npx tsc --noEmit` — чисто; `npx vitest run --project unit` по затронутым каталогам; вес JS экрана заявки до и после
  (`node scripts/js-weight.mjs`) — прирост ≤ 6 КБ gzip, иначе окно — `next/dynamic` по нажатию.

### Task 4: фото (§3), основная сессия — сделано (`39c52ac8`)

**Files:** `apps/web/public/stand-photos/*`, Create `apps/web/scripts/stand-photos.mjs`; Modify `src/platform/stand-photos.ts` и тест,
`src/modules/files/providers/{static.ts,providers.test.ts}`, `src/kit/{PhotoImage,PhotoSlot,PhotoChoice,PhotoGallery,WorkCard}.tsx` и `photo.test.tsx`, `src/kit/photo.css`,
`src/app/(app)/_home/{landing-media.ts,GuestLanding.tsx,GuestHome.tsx,GuestHome.test.tsx,BuyerHomeView.test.tsx}`, `login/role-photos.ts`,
`requests/new/choice-photos.ts`, `ui-kit/photos/page.tsx`, `src/seed/{data.ts,portfolio-files.ts}`, `seed.int.test.ts`, `upload.int.test.ts`, `catalog.int.test.ts`,
`docs/deploy/vps.md` (строка о пересеве).

**Interfaces (Produces):**
```ts
export type StandPhotoUse = "portfolio" | "report" | "hero" | "hero-phone" | "extra";
/** Прежний ключ файла → нынешний: база засеянного стенда хранит старые имена. Удалить после пересева. */
export const RENAMED_STAND_PHOTOS: Readonly<Record<string, StandPhotoKey>>;
export function currentStandKey(storageKey: string): string;      // "stand-photos/kitchen-sage.webp" → "stand-photos/kitchen-corner-oak.webp"
export function heroPhoto(device: Device): LandingImage;
// PhotoImage, PhotoSlot, WorkCard, PhotoChoice: eager?: boolean | "main"   ("main" — ещё и fetchPriority="high")
```
- [ ] Тест манифеста: пределы по `use` (420, 220, 160 КБ), каталог ≤ 6 МБ, `crop` в записи, ровно по одному `hero` и `hero-phone`, карта прежних
  ключей указывает на существующие снимки и не содержит нынешних ключей.
- [ ] `static.ts`: `downloadUrl` и `get` применяют `currentStandKey`; тест на старый и новый ключ.
- [ ] Файлы, скрипт, приложение 1; прогон скрипта с кэшем даёт те же `sha256`.
- [ ] `eager`: `loading="eager"`, без `photo-reveal`; `priority` и `preload` в `next/image` не используются, кроме `preload` у главного фото лендинга
  (документация Next 16 — в `node_modules/next/dist/docs`). Найти, какой снимок назван в предупреждении LCP на `/login`, заявке, `/executors`, `/catalog`,
  `/executors/1`, «Ходе работ», и проверить, что его больше нет.
- [ ] `PhotoChoiceGroup`: ошибка сразу под `legend`; первый ряд плиток — `eager`.
- [ ] Сид: 20 работ, готовые сделки, отчёты и витрина — новые ключи и тексты по кадрам (таблица в приложении 1 спеки, столбец «заменяет»).
- [ ] Снимки `/`, `/login`, `/catalog`, `/executors/1`, `/requests/new`, сделка — телефон и компьютер, обе темы; просмотр глазами.

### Task 5: код входа через SMSC (§4.2–4.6)

**Files:** Create `services/identity/internal/{smsc.go,smsc_test.go,sms_check.go,sms_check_test.go}`; Modify `internal/{otp.go,otp_sender.go,config.go,run.go}`,
`queries/{otp.sql,rate_limits.sql}` (и `go tool sqlc generate`), `internal/{otp_harness_test.go,otp_request_test.go,run_test.go,config_test.go}`, `pkg/idem/{idem.go,idem_test.go}`,
`proto/senim/identity/v1/identity.proto` (и генерация `gen/go`, `apps/web/src/gen`).

**Interfaces (Produces):**
```go
// otp_sender.go — договор отправителя
// nil — принято или исход неизвестен (тогда WARN); errOTPUndeliverable — номер не принимает SMS;
// errOTPNotSent и любая другая ошибка — точно не отправлено.
type OtpSender interface{ Send(ctx context.Context, phone, code string) error }

// smsc.go
type SMSCConfig struct{ APIKey, Sender string }
func newSMSCSender(cfg SMSCConfig, log *slog.Logger) *smscSender
func smsText(code string) string // «ARNA: код для входа 123456. Никому его не сообщайте.»
const ( smscParallel = 5; smscConnect = 1500 * time.Millisecond; sendBudget = 4 * time.Second; sendReserve = 600 * time.Millisecond; revertBudget = time.Second )

// config.go: ServeConfig.SMSC SMSCConfig — читается при IDENTITY_OTP_PROVIDER=smsc
// IDENTITY_SMSC_API_KEY (Required, без пробелов), IDENTITY_SMSC_SENDER (пусто; ≤ 11 печатных ASCII; ≤ 15 цифр)

// pkg/idem
func Forget(ctx context.Context, tx pgx.Tx, method, key string) error
```
```sql
-- name: RetireOtpCodes :many        … RETURNING id
-- name: InsertOtpCode :one          … RETURNING id
-- name: DeleteOtpCode :exec
-- name: ReviveOtpCodes :execrows    -- consumed_at = NULL: id из списка, срок не вышел, действующего кода у номера нет
-- name: ReleaseRateLimit :exec      -- count = 0 по ключу паузы
```
- [ ] **`smsc_test.go`** (`httptest`, два сервера): тело запроса (`apikey`, `phones=+7…`, `mes`, `charset`, `fmt`, `valid`, `sender` только если задан), адрес без
  параметров; `{"id":1234,"cnt":1}` и `{"id":"1234"}` → nil; каждый код 1–9 → своя ошибка, в том числе ответ с `error_code` и `id` вместе; HTTP 302,
  403, 500 → `errOTPNotSent`; 200 с HTML, пустое тело, обрыв после запроса, таймаут ответа → nil и WARN; первый адрес не принимает
  соединение → второй получает запрос; первый принял и молчит → второй не вызывается; шесть одновременных — одновременно идут пять;
  в журнале и в тексте ошибок нет ключа, номера и кода, `smsc_error` есть.
- [ ] **`otp_request_test.go`**: `TestCodeCommittedBeforeSend` (отправитель внутри `Send` видит код в базе другим соединением);
  `TestSendFailureLeavesNoCodeAndKeyIsReusable` — теперь `otp_send_failed` (FailedPrecondition), повтор сразу проходит;
  `TestUndeliverable`; `TestRefusedResendRevivesPreviousCode` (первый код входит); `TestExpiredCodeNotRevived`; `TestReplayDuringSendDoesNotResend`;
  `TestCallerGoneStillSends`; `TestHourlyLimitStaysAfterRefusal`; `TestRevertFailureStillAnswers`.
- [ ] **Стенд:** засеянность читается до лимитов; запросы остальных номеров — на своих ключах `otp:sms:…` с лимитами не слабее умолчаний
  (§4.5). `TestStandSmscSeededStaysOnScreen` (код в ответе, `Send` не вызван), `TestStandSmscUnknownGetsSMS` (кода в ответе нет),
  `TestStandSmscLimitsNotWeaker` (в конфиге 100 000 — шестой запрос в час отказан, пауза 60 с, префикс 50),
  `TestStandSmscSeededDoNotSpendSmsLimits` (30 входов засеянными с адреса не мешают SMS с него), `TestProdSmscDoesNotReadSeeded`.
- [ ] **Конфигурация:** `smsc` разрешён во всех окружениях, `mock` в prod запрещён; пустой ключ, пробелы в ключе, длинное имя — ошибка с именем
  переменной без значения; `newSender`.
- [ ] **`sms-check`:** `identity sms-check --phone +7…` — `LoadSMSCheck` читает только `IDENTITY_SMSC_*`; баланс, стоимость, число SMS полями журнала;
  отказ — код и пояснение; `cost=1` в запросе обязателен (тест падает, если его нет); `balance.php` — тот же POST с ключом в теле;
  адрес недоступен — в выводе нет ни ключа, ни номера (`url.Error.Err`, а не `err`).
- [ ] `TestSMSTextBrand`: название в `smsText` совпадает с `name` в `apps/web/src/config/brand.ts`, длина ≤ 70 знаков.
- [ ] Комментарии `RequestOtp` в proto и в коде описывают новый порядок; генерация командами из корневого `package.json`; `go tool buf lint`,
  `go vet ./services/identity/... ./pkg/idem/...`, `go test` этих пакетов, `golangci-lint` по ним.

### Task 6: события и коды ошибок в web (§4.2, таблицы 4.3 и 4.4)

**Files:** Modify `apps/web/src/modules/notifications/{sms.ts,index.ts}` и тесты, `src/platform/env.ts` и `env.test.ts`, `src/platform/jobs/index.ts` и тест,
`src/platform/errors.ts` (если класс ошибки там), `src/modules/identity/{remote-errors.ts,remote-errors.test.ts}`, `src/i18n/ru/{identity,notifications}.ts`,
`src/app/(app)/login/{actions.ts,LoginFlow.tsx}` — только если отказ не ложится у поля, `test/stubs/identity.ts`, `apps/web/docs/OWNER_TODO.md`,
`apps/web/docs/bank/04-security-and-data.md`, `src/modules/requests/drafts.ts` и `executors/[publicNumber]/actions.ts` (пределы). `apps/web/README.md` и
`docs/bank/01-overview.md` — Task 17: их правит один исполнитель.

**Interfaces (Produces):**
```ts
export type SmsResult =
  | { outcome: "sent"; providerMessageId: string }
  | { outcome: "undeliverable"; smscError: 7 | 8 }
  | { outcome: "unclear" };
export interface SmsProvider { readonly name: "mock" | "smsc"; send(input: { phone: string; text: string; messageId: string }): Promise<SmsResult> }
export function createSmscProvider(config: { baseUrl: string; apiKey: string; sender?: string }, fetchFn?: typeof fetch): SmsProvider;
// platform/jobs
export class PermanentJobError extends Error {}   // повтор не поможет: задача сразу FAILED
// env: SMS_PROVIDER: "mock" | "smsc"; SMSC_API_KEY; SMSC_SENDER; SMSC_BASE_URL (https://smsc.kz)
```
- [ ] Тесты `sms.test.ts` — строки таблицы 4.2 (подставной `fetch`): тело, `id=notification-<id>`, `maxsms=3`; `redirect: "manual"`; 1, 5, 6 →
  `PermanentJobError`; 2, 3, 4, 9, HTTP ≠ 200 → обычная ошибка (повтор); каждая причина из списка §4.3 «Время» и ошибка сертификата → повтор;
  7, 8 → `undeliverable`; обрыв, не JSON, принял запрос и молчит → `unclear`. Срок вызова — 15 с.
- [ ] Задача: `undeliverable` → `sms.undeliverable`, `unclear` → `sms.unclear` (WARN), обе `DONE`; `PermanentJobError` → `FAILED` с первой попытки (int-тест очереди).
- [ ] `env.ts`: `smsc` требует ключ; в prod `SMSC_BASE_URL` — только `https://`; `SMS_HTTP_*`, `SMS_SENDER` удалены; остальные проверки стенда — как были.
- [ ] `remote-errors`: `otp_undeliverable` → `fail.validation(…)`, `otp_send_failed` → UNAVAILABLE с текстом §4.3; таблица — 58 кодов; int- или DOM-тест входа:
  первый текст — под полем номера, второй — общей ошибкой, на шаге кода оба — у «Отправить ещё раз».
- [ ] Документы web (кроме `README.md` и `01-overview.md` — Task 17): без упоминаний `http`-каркаса; файл-пример переменных агенту недоступен — строки для владельца в отчёт.
- [ ] **Часть E в тех же файлах:** `productionChecks` — `FILE_URL_SECRET` и `CRON_SECRET` не короче 32 знаков, четыре секрета различны, только при
  `APP_ENV=prod` (ожидания в `env.test.ts` получают настоящие длинные значения); `claim()` не берёт зависшую задачу, у которой попытки
  кончились, а переводит её в `FAILED`; `errorFields` пишет код и сообщение `error.cause` через ту же маску.
- [ ] **Пределы (security-2):** `publishRequest` — `enforceRateLimit` с ключом `request.publish:<id человека>` и пределом `{ limit: 10, windowSec: 86400 }` до транзакции;
  приглашения — ещё и 30 в сутки (`executors/[publicNumber]/actions.ts`); тексты — в `ru`. Int-тест: одиннадцатая заявка за сутки — отказ,
  заявка остаётся черновиком. Проверить, что сид и e2e-сценарии в предел укладываются.

### Task 7: развёртывание, инструменты, документы (§4.4–4.8)

**Files:** Modify `deploy/compose/compose.yaml`, `deploy/vps/{compose.stand.yaml,compose.prod.yaml,senim,stand.vars.example,stand.vars.prod.example}`, `tools/standinit/main.go`,
тесты `tools/standinit/*_test.go`, `testdata/stand-render.golden`, `tools/services/services_test.go`, `docs/prod-readiness.md`, `docs/deploy/vps.md`,
`docs/adr/013-*.md` (ссылка), `CLAUDE.md` (строка об ADR-020); Create `docs/adr/020-sms-smsc.md`.

- [ ] `compose.stand.yaml`: `IDENTITY_OTP_PROVIDER: ${IDENTITY_OTP_PROVIDER:-mock}`, `IDENTITY_SMSC_API_KEY: ${SMSC_API_KEY:-}`, `IDENTITY_SMSC_SENDER: ${SMSC_SENDER:-}`;
  `web` остаётся `SMS_PROVIDER: mock`. `compose.prod.yaml`: `IDENTITY_OTP_PROVIDER: smsc`, `SMS_PROVIDER: smsc`, ключ и имя — обоим сервисам.
  `compose.yaml` (локальный): web — `smsc`, `SMSC_API_KEY: dev-unused`, `SMSC_BASE_URL: http://sms.invalid`.
- [ ] `senim`: `check_prod` — `SMSC_API_KEY|ключ API SMSC.kz (личный кабинет, раздел API)`, без `SMS_HTTP_*` и `IDENTITY_OTP_PROVIDER`; пустой `SMSC_SENDER` — предупреждение,
  не отказ; стенд с `IDENTITY_OTP_PROVIDER=smsc` и пустым ключом — отказ у `up` и `restore` до первого вызова docker (тест — рядом с «prod restore
  checks files first»); иное значение провайдера, чем `mock` и `smsc`, — отказ.
  Новая команда `sms-check`: номер со стандартного ввода (`read_phone`), `compose run --rm --no-deps -T identity sms-check --phone "$phone" </dev/null`; `usage`.
- [ ] `standinit`: `ownerSections` — `SMSC_API_KEY`, `SMSC_SENDER`, `IDENTITY_EMAIL_PROVIDER`, флаги; образец prod — «шесть ключей», пустой `SMSC_SENDER` допустим.
  `init` стенда пишет `IDENTITY_OTP_PROVIDER=mock`, `SMSC_API_KEY=`, `SMSC_SENDER=` с пояснением; те же строки — в `stand.vars.example`.
  `TestInitVarsCoverCompose` не меняется; в `services_test.go` ключей только стенда — 15.
- [ ] Тесты: эталон стенда обновлён только тремя строками; уже созданный `stand.vars` обоих режимов со старыми строками проходит `need_vars`;
  `senim sms-check` не печатает номер и ключ; `go test ./tools/...`.
- [ ] ADR-020 — решение, варианты, последствия, исключение «текст SMS в identity»; `prod-readiness.md` — SMS больше не блокер кода, остались ключ, имя
  отправителя и провайдер почты, и пункт «Кто и как узнаёт о падении» — условие запуска (внешняя проверка `/api/v2/healthz`, возраст копии,
  место на диске), и строка о журнале действий `identity`: записи `senim.identity.audit` хранятся до получателя (план 6); `vps.md` — раздел «SMS через SMSC.kz»: ключ, имя, список IP, «Режим тестирования», `sms-check`, стенд с настоящими SMS,
  небольшой остаток на счёте на время проверки; в разделе о сервере — вход по ключу (`PasswordAuthentication no`, `PermitRootLogin
  prohibit-password`, `sshd -t`, проверка вторым окном до закрытия первого) и `unattended-upgrades`.
- [ ] `deploy/vps/backup-entrypoint.sh`: `uploads/` не попадает в архив файлов (`--exclude='./uploads'`); тест комплекта.

### Шаг 0: общая база пакетов D (основная сессия, до Task 8–12)

**Files:** Create `src/platform/city.ts` (только сервер); Modify `src/modules/requests/{negotiation-state,offer-prices,offers,geocoder,deal-address,client,index}.ts`,
`src/modules/deal-core/queries.ts`, `src/i18n/ru/requests.ts` (`errors`), `src/i18n/ru/app/operator-deals.ts` (`audit.actions`); Create
`src/modules/requests/point.ts`; тесты рядом.

**Interfaces (Produces):**
- `currentMasterPrice({ priceTiyn, deal, proposals })` — цена сделки → последняя неотозванная цена мастера → цена отклика;
- `OfferPriceState.open: { party, amountTiyn } | null` и `publicNumber` мастера; `IncomingListItem.priceNeeded: boolean`;
- `DealListItem.needsPosition: boolean` — открытый спор ждёт позиции смотрящего;
- `cityCenter`, `cityKey`, `isCityCenter`, `addressHasCity`, `mapQuery` (`platform/city`); `pointOf` — в серверном `point.ts`, центр города точкой не
  считается (таблица городов в браузер не попадает).

- [x] Тесты и код; int-тесты: отозванная цена, встречная цена, спор с позицией и без, адрес с центром города.
- [ ] Коммит — после потоков A, C, E: общие файлы с ними.

### Task 8: П1, заявка покупателя (§5.1)

**Files:** строка «П1» таблицы §5.7 (файл правит только хозяин); `src/app/(app)/_upload/usePhotoUploads.ts` — только если памяти шага нужен новый вход (готовые файлы).

- [ ] nb-2: память шага `room` — описание, отметка, файлы `{ id, name, url, at }` (адрес с сервера); старше 23 часов — не восстанавливать; «Дальше» не
  стирает; помощник ИИ переписал поля — стирается память этих шагов; отправка и «Удалить черновик» стирают всё, включая метку `new-…`.
  Тесты: «назад», перезагрузка, уход по вкладке, следующая заявка чистая, файл старше 23 часов не всплывает.
- [ ] nb-3: город пуст, пока шаг места не пройден; есть прошлая заявка — её город. Тест на базе.
- [ ] nb-4: `repeatRequest(user, { requestId, clientKey })` — §5.1 дословно. Байты файлов читаются и сохраняются до транзакции; транзакция
  упала — копии останутся неприкреплёнными и уйдут чисткой. Int-тесты: чужая заявка — NOT_FOUND, не отменённая — CONFLICT, два вызова с
  одним ключом — один черновик, прошедшая дата не копируется, мастер прямой заявки недоступен → TENDER, файлы старой заявки на месте, файлы дизайн-проекта не скопированы, 11-й повтор за сутки — отказ.
- [ ] `sendToAll(user, { requestId })` — условное обновление и аудит; `getDraft().target` — ещё и город, и виды мебели. Предупреждение на шаге места.
- [ ] «Удалить черновик»: `ConfirmDialog`, переход DRAFT → CANCELLED, черновик исчезает с главной и из списка.
- [ ] nb-5, nb-15, nb-16, nb-17, nb-18, nb-19, db-18 — по таблице §5.1.

### Task 9: П2, главная, вход, мастера, торг (§5.2)

**Files:** строка «П2» таблицы §5.7 (файл правит только хозяин).

- [ ] Главная (nb-14, nb-18, db-4, «Запрос отправлен…», черновик ниже отправленной заявки) — таблица случаев в `buyer-home.test.ts`: спор, спор без
  моей позиции, запрос перевода при MANUAL, приёмка, идущие, отзыв последним; «Все сделки · N», когда показаны не все.
- [ ] db-6: предел — §5.2 дословно: только покупатель и только при открытой цене мастера; отказ узнаётся по `details.reason`, не по тексту.
  Int-тесты: ровно цена мастера — `sameAmount`, +1 тенге — отказ с суммой, мастер отвечает ценой выше — можно, открытой цены нет — можно.
- [ ] db-17: `publicExecutorView(s)` заполняет `completedDeals` из `executorStats().successful`; экраны поле не меняют (R12).
- [ ] db-3: обещание покупателю (`offer.ts`) и ADR-018 («Последствия» и п. 6 — почта после первого шага анкеты); строку мастера в
  `master-register.ts` пишет П4.
- [ ] web-5: `linkFor` → чат; мёртвые экспорты удалить.
- [ ] db-5, nb-6 (страница мастера), nb-9, nb-10, nb-11, nb-12 с op-20 и db-16, nb-13, nb-20, op-15 с ms-5, «уровень» вместо «ценовой группы» — §5.2.
  Адрес «Назад» собирается из проверенных параметров, готовый адрес из параметра не принимается.

### Task 10: П3, сделка (§5.3)

**Files:** строка «П3» таблицы §5.7 (файл правит только хозяин).

- [ ] db-1: MANUAL — слова «запрос», уведомление операторам в транзакции `payForDeal` (только новая операция, без SMS); одни и те же слова в тосте,
  карточке, списке. db-2 — текст на экране оплаты и в «Помощи».
- [ ] «Что заказано» — одна функция данных на п. 1.2 договора и на экран (`subjectRows`), договор побайтно прежний (тест рендера).
- [ ] `schedule.ts`: до `startedAt` даты готовности нет; таблица `deal-card` для обеих сторон: оплачено — 0–3 дня, с 4-го дня, работа в срок, срок
  прошёл.
- [ ] Окончена без оплаты в журнале: блока денег нет у обеих сторон, в списке — «Оплаты не было»; отмена снимает неподписанную оферту
  (`withdrawContract` через порт `documents`, та же транзакция; тест: оферта SUPERSEDED).
- [ ] Уведомления — §5.3: название и номер в тексте, заголовок без сумм и имён; отказ банка — таблица «операция → кому»; снятие приостановки —
  только когда сделка продолжается. Тест на число уведомлений по каждому решению спора и на отказ `RELEASE`. Новый сторож слов.
- [ ] db-11: точка, равная центру города из справочника, — «точки нет» и при сдаче, и в ссылках на карты.
- [ ] Остальные строки §5.3 — каждая со своим тестом представления; «Помощь» во время анкеты — мастерская (`becomingMaster`).

### Task 11: П4, мастер (§5.4)

**Files:** строка «П4» таблицы §5.7 (файл правит только хозяин).

- [ ] ms-3 и web-9: правило цены — одно (`currentMasterPrice`, «Шаг 0»), им пользуются список, лента и Главная мастера; `listMyOffers` отдаёт сумму
  встречной цены, `countersOf` и предел 8 удаляются. Int-тест: после торга, после отзыва, в сделке, встречная у девятого предложения.
- [ ] ms-6: третье состояние строки денег `disputed` из `frozenEntry`; сумма «до приёмки» без него; сумма всех карточек равна прежней.
- [ ] ms-4: после первого шага без подтверждённой почты — `/email?next=/register/executor?step=name`; ИИН повторно не вводится; e2e регистрации.
- [ ] nb-6 («Условия замера» в «Компании» скрыты при выключенном флаге, сохранённые значения не стираются) — тест отправки формы.
- [ ] ms-1, 5, 8–13, 16, 17, 20 и сноска — §5.4. Обещаний «без документов» не писать.

### Task 12: П5, оператор (§5.5)

**Files:** строка «П5» таблицы §5.7 (файл правит только хозяин).

- [ ] web-1: блок «Переписка» на карточках спора и сделки — `getChat(user, offerId, { attachments: true })` только для чтения, без полей ввода; «Закрыть
  чат» — `ReasonWindow`, «Открыть снова» — без причины; `requireUser("OPERATOR")`, как в модуле (R13). Тесты: чужая роль — отказ,
  закрытый чат виден, причина закрытия обязательна.
- [ ] op-4 и выплата раньше распоряжения: `failManualOperation` — та же проверка `assertParentConfirmed`, что у подтверждения; карточка без формы, пока
  распоряжение не подтверждено; подтверждение выплаты и возврата — `ConfirmDialog` с именем, суммой, последними 4 знаками счёта.
- [ ] «Сдача и ход работ» в карточке спора — готовое чтение `deal-core`; фото — подписанные ссылки; без адреса сверх того, что уже видит оператор.
- [ ] op-2, 3, 6 (подпись окна по операции), 7, 9–14, 18, 19, кто открыл спор, миниатюры, автор действия, скан документа, свёрнутая история —
  §5.5. ИИН — последние 4 знака.
- [ ] Журнал: имя сотрудника — из `operatorNameOf`, без N+1. `TZ_COMPLIANCE.md`: пункты 4.3, 9.10, 11.4 и дата вверху.

### Task 14: журнал ИИН, лимит номера, сброс 2FA (§5а), после Task 5

**Files:** Modify `services/identity/queries/retention.sql` (и `sqlc generate`), `internal/{verify.go,mfa.go,otp.go}` (комментарий о лимитах), тесты `retention_test.go`,
`otp_verify_test.go`, `mfa_test.go`. Строку в `docs/prod-readiness.md` пишет Task 7.

- [ ] `DeleteOldPublishedOutbox` не удаляет `senim.identity.audit`; тест: старая запись аудита остаётся, прочие уходят.
- [ ] Счётчик номера — после найденного живого кода (рядом с `CountOtpAttempt`); счётчик адреса — первым, как сейчас. Тесты: 20 попыток без кода —
  номер не закрыт; 20 неверных кодов по живым кодам — закрыт; перебор одного кода — 5 попыток, как сейчас.
- [ ] `resetMfa` вызывает `RevokeUserSessions`; тест: после сброса прежний токен не действует, 2FA подключается по новому входу.

### Task 15: файлы доходят целиком и не копятся (§5а)

**Files:** Modify `apps/web/src/proxy.ts`, `next.config.ts`, `src/modules/files/{upload,local-transfer,cleanup,prune,policy,signing}.ts` и провайдер `local`, `src/jobs.ts`,
`src/platform/db.ts`, `src/modules/requests/{covers,adapters,offers}.ts`, вложения чата в `modules/companies/chat.ts`, `chats/_parts/chat-view.ts`, `i18n/ru/files.ts`; тесты рядом;
Create `e2e-v2/upload-size.spec.ts`.

- [ ] `matcher` без `/api/files/upload`; тест на список адресов (стенд за паролем: маршрут сам требует вход — проверить и записать в комментарий).
- [ ] Размер из `createUpload` — в токене; `finalizeUpload` сверяет с принятым, прежний токен без размера проходит; текст — `ru.files.errors.incomplete`.
- [ ] Приём пишет поток в файл со счётчиком; превышение и обрыв удаляют файл; `proxyClientMaxBodySize: "5mb"` (имя параметра — по документации
  Next 16.4.6 в `node_modules`).
- [ ] Чистка: задача раз в 10 минут, пачками до пустой выборки; для `local` — `pruneLocalFiles` по папке `uploads` со сроком 2 часа; второй предел —
  200 файлов в сутки. Тест: свежий файл остаётся, старый уходит, папки других назначений не тронуты, prod разрешён.
- [ ] Уменьшенная копия для `REQUEST_ROOM` и `MESSAGE`, списки и чат берут `previewUrl`; старые файлы — исходник. Лишнее чтение портфолио удалить.
- [ ] `PrismaPg` — сроки §5а; прогнать `seed.int` и одну int-пачку: ни один запрос не упирается в 30 с.
- [ ] `upload-size.spec.ts`: PDF 12 МБ в заявке — сохранено столько же байт, сколько отправлено.

### Task 16: форма не уходит без фото (§5а, web-2, web-11), после Task 3

**Files:** Modify `src/app/(app)/_upload/usePhotoUploads.ts`, `src/features/upload/{state,transfer}.ts`, формы `ReadyForm`, `DisputeForm`, `ProgressForm`, `WorkForm`, `KycForm`,
`VisitForm`, `WizardRoom`, `chats/[offerId]/ChatRoom`, `i18n/ru/files.ts` (после Task 15), тесты рядом.

**Interfaces (Produces):** `PhotoUploads.blocked: "uploading" | "failed" | null` вместо `busy` (поле `busy` удаляется, места вызова переходят на `blocked`).

- [ ] Отправка при `failed` — отказ у поля фото: «Не все фото загрузились: повторите или уберите их». Чат — то же, текст сообщения не теряется.
- [ ] Две загрузки сразу, остальные ждут; без прогресса 45 с — отказ с «Повторить»; «Убрать» прерывает XHR; ошибка удаления на сервере не
  роняет страницу. Тесты автомата и DOM-тест `ReadyForm`.

### Task 17: документы о деньгах и README (§5а)

**Files:** Modify `apps/web/docs/bank/{01-overview,02-architecture,03-escrow-integration,05-demo-script,06-bank-api-landscape}.md`, `apps/web/docs/bank/openapi.yaml`,
`apps/web/README.md`, `apps/web/docs/GLOSSARY.md`, `README.md`; Create `apps/web/docs/bank/money-model.test.ts` или строка в существующем стороже текстов.

- [ ] Все суммы и доли — ADR-015: покупатель платит X, мастер получает X − 6 % (вниз до тиына), доход платформы — 6 %. Примеры пересчитать, а
  не заменить слова: 1 500 000 ₸ → мастеру 1 410 000 ₸, платформе 90 000 ₸.
- [ ] Сторож: в `docs/bank`, `README.md`, `GLOSSARY.md` нет «2%», «X + 2», «X − 4», «1 530 000», «1 440 000» рядом с деньгами сделки.
- [ ] README корня и web: нет `git subtree pull` из демо, несуществующего `check.yml`, раздела о Vercel; есть ссылки на `docs/deploy/vps.md` и
  `docs/prod-readiness.md`; порядок запуска web поднимает identity.
- [ ] SMS в `README.md` web и `01-overview.md`: провайдер — SMSC.kz (`SMS_PROVIDER=mock|smsc`, `SMSC_API_KEY`, `SMSC_SENDER`, §4.4), `http`-каркаса и
  `SMS_HTTP_*` больше нет.
- [ ] Файлы `04-security-and-data.md` и `OWNER_TODO.md` не трогать — их правит Task 6.

### Task 13: выпуск (основная сессия)

- [ ] Пересев e2e-базы; пересъёмка `public/app-screens` (`scripts/shots.ts`), сверка манифеста.
- [ ] Полная проверка: Go (vet, golangci-lint, buf lint, test), web (typecheck, lint, test), `check:chunks` по production-сборке, e2e чтения и сценариев.
- [ ] Снимки 63 экранов «до / после», телефон и компьютер, обе темы, 320 px и 130 %; независимая оценка ветки (≥ 8/10), правки.
- [ ] Отчёт `docs/ux/2026-12-23-usability-and-quality.md`: что исправлено, что решает владелец. Коммиты, пуш ветки, CI зелёный, PR.
- [ ] Уборка: порты, лишние базы, кэши, временные файлы; память.

## Порядок и параллельность

1. Task 0 и 4 — сделаны. 2. Вместе: поток A (Task 1 и 2 → Task 3 → Task 16), поток C (Task 5 → Task 14; Task 6; Task 7), поток E (Task 15,
Task 17). 3. В каждом потоке — независимое ревью и правки; дальше — при оценке ≥ 8/10. 4. «Шаг 0», затем Task 8–12 — вместе, после всех трёх потоков (у
каждой своя тестовая база). 5. Ревью и правки. 6. Task 13.
