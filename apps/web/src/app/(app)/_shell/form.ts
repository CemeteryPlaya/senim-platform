"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { errors } from "@/i18n/ru/errors";
import { handleActionError, type StaleDeps } from "@/kit";
import type { ActionResult } from "@/platform/action";
import { logger } from "@/platform/logger";
import { ONBOARDING_SCREENS, safeLocalPath, to } from "./paths";

/** Где человек сейчас: путь и строка запроса (в браузере — `window.location`). */
export type Here = { pathname: string; search: string };

/** Что делать с ответом действия. */
export type Outcome<T> =
  | { kind: "success"; data: T }
  | { kind: "leave"; href: string }
  | { kind: "error"; error: string; fieldErrors: Record<string, string> };

/** Адрес экрана v2 с возвратом сюда же: `next` — только путь этого сайта (safeLocalPath). */
function withNext(screen: string, here: Here): string {
  // Уже на этом экране (вход, согласие): возврат на самого себя дал бы петлю — next опускается.
  if (here.pathname === to(screen)) return to(screen);
  // На экране первого шага (согласие, имя) возврат — его собственный `next`: адрес самого шага вложил бы
  // `next` в `next`, и после шагов человек вернулся бы на пройденный шаг.
  const query = new URLSearchParams(here.search);
  // Смена имени (`/welcome?change=1`) своего `next` не несёт: человек после входа возвращается в «Мои данные».
  const onboardingNext = here.pathname === to("/welcome") && query.get("change") === "1" ? to("/profile/data") : (query.get("next") ?? "/");
  const next = ONBOARDING_SCREENS.includes(here.pathname) ? safeLocalPath(onboardingNext) : safeLocalPath(here.pathname + here.search);
  return next === "/" ? to(screen) : `${to(screen)}?${new URLSearchParams({ next })}`;
}

/**
 * Ответ Server Action → что делать форме (чистая функция, без React и браузера).
 *
 * Те же коды, что у `leaveIfSignedOut` в v1: UNAUTHENTICATED (сессия истекла посреди формы) — на вход v2, CONSENT_REQUIRED
 * (сменилась редакция согласия) — на экран согласия v2; оба — с возвратом на текущий экран. Прочие ошибки остаются
 * на экране: общий текст и по первому сообщению на каждое поле.
 */
export function outcomeOf<T>(result: ActionResult<T>, here: Here): Outcome<T> {
  if (result.ok) return { kind: "success", data: result.data };
  if (result.code === "UNAUTHENTICATED") return { kind: "leave", href: withNext("/login", here) };
  if (result.code === "CONSENT_REQUIRED") return { kind: "leave", href: withNext("/consent", here) };
  const fieldErrors: Record<string, string> = {};
  for (const [name, messages] of Object.entries(result.fieldErrors ?? {})) {
    if (messages[0] !== undefined) fieldErrors[name] = messages[0];
  }
  return { kind: "error", error: result.error, fieldErrors };
}

/**
 * Кнопка, которой отправили форму (`event.nativeEvent.submitter`): только `<button>` и `<input>`. Её `name=value`
 * попадает в поля формы, и сервер различает несколько кнопок отправки («Получить код», «Отправить ещё раз»).
 * Чистая функция: проверяет по `tagName`, а не по классам DOM.
 */
export function submitterOf(nativeEvent: unknown): HTMLButtonElement | HTMLInputElement | null {
  if (typeof nativeEvent !== "object" || nativeEvent === null || !("submitter" in nativeEvent)) return null;
  const submitter = (nativeEvent as { submitter: unknown }).submitter;
  if (typeof submitter !== "object" || submitter === null || !("tagName" in submitter)) return null;
  const tag = String((submitter as { tagName: unknown }).tagName).toUpperCase();
  return tag === "BUTTON" || tag === "INPUT" ? (submitter as HTMLButtonElement | HTMLInputElement) : null;
}

/**
 * Поля формы → простой объект для Server Action (схему и разбор значений держит `action()` на сервере). Пустое поле файла
 * (браузер кладёт `File` размером 0, когда файл не выбран) не передаётся — как в v1: необязательный файл просто отсутствует.
 * Повтор имени — последнее значение.
 */
export function formDataToInput(data: FormData): Record<string, FormDataEntryValue> {
  const input: Record<string, FormDataEntryValue> = {};
  for (const [name, value] of data.entries()) {
    if (typeof value === "string" || value.size > 0) input[name] = value;
  }
  return input;
}

/** Поле формы глазами `useActionForm`: имя, тип и атрибуты (`aria-invalid`, `data-field`). Подходит любой элемент формы. */
export type FieldLike = { name?: string; type?: string; disabled?: boolean; getAttribute: (name: string) => string | null };

/**
 * Имя поля, которое правит человек: `name`, а у видимого поля с маской (имя — у скрытого поля рядом) — `data-field`.
 * Не поле формы — `null`.
 */
export function fieldNameOf(target: unknown): string | null {
  if (typeof target !== "object" || target === null || !("getAttribute" in target)) return null;
  const field = target as FieldLike;
  return field.name || field.getAttribute("data-field") || null;
}

/**
 * Человек правит поле `name`: его ошибка снимается, а общая ошибка формы — тоже, если это тот же текст (отказ проверки
 * несёт первое сообщение поля и общим текстом; экран прячет его, пока он стоит у поля, — без поля он всплыл бы плашкой).
 * «Проверьте заполнение полей» уходит вместе с последней ошибкой у поля: проверять больше нечего. Прочие общие ошибки
 * (лимит, отказ сервиса) остаются. У поля ошибки не было — `null` (менять нечего).
 */
export function clearedByEdit(
  error: string | null,
  fieldErrors: Record<string, string>,
  name: string | readonly string[],
): { error: string | null; fieldErrors: Record<string, string> } | null {
  const keys = (typeof name === "string" ? [name] : name).filter((key) => fieldErrors[key] !== undefined);
  if (keys.length === 0) return null;
  const rest = { ...fieldErrors };
  let next = error;
  for (const key of keys) {
    if (next === fieldErrors[key]) next = null;
    delete rest[key];
  }
  if (next === errors.invalid && Object.keys(rest).length === 0) next = null;
  return { error: next, fieldErrors: rest };
}

/**
 * Первое по порядку формы поле с ошибкой: `aria-invalid="true"` (так помечают ошибку поля kit) или имя из ошибок
 * ответа. Скрытые и отключённые поля пропускаются: в них нельзя поставить фокус.
 */
export function firstInvalid<F extends FieldLike>(fields: readonly F[], fieldErrors: Record<string, string>): F | null {
  for (const field of fields) {
    if (field.type === "hidden" || field.disabled) continue;
    const name = fieldNameOf(field);
    if (field.getAttribute("aria-invalid") === "true" || (name !== null && name in fieldErrors)) return field;
  }
  return null;
}

/**
 * Поле кода из приложения-аутентификатора в форме действия оператора с деньгами (подтверждение и отказ операции банка,
 * повтор, решение спора): появляется, когда действие ответило MFA_REQUIRED (второй шаг пройден давно или не пройден).
 */
export const MFA_CODE_FIELD = "mfaCode";

/** Проверка кода из приложения (server action v2 второго шага входа без `next`): верный код отмечает сессию «пройдено сейчас». */
export type VerifyCode = (input: { code: string }) => Promise<ActionResult<unknown>>;

export type UseActionFormOptions<I, T> = {
  /** Вызывается с данными успешного ответа. */
  onSuccess?: (data: T) => void;
  /** Как собрать вход действия из формы; по умолчанию — поля формы как есть (`formDataToInput`). */
  toInput?: (data: FormData) => I;
  /**
   * Форма на экране (`useRef`): нужна, когда отправляют программно (`submit(data)`, `reject(...)`) и `onSubmit` формы
   * не вызывается, — тогда снятие ошибки при правке и фокус к первой ошибке всё равно работают.
   */
  formRef?: RefObject<HTMLFormElement | null>;
  /** Правка поля `name` снимает и ошибки этих ключей (поле называется иначе, чем ошибка: «furnitureType» → «furnitureTypeId»). */
  clears?: (name: string) => readonly string[];
  /**
   * Протокол второго фактора (формы оператора, `useOperatorForm`): действие ответило MFA_REQUIRED — форма просит код
   * (`needsCode`, поле `MFA_CODE_FIELD` — `SecondFactorField`); следующая отправка сначала проверяет код этим вызовом, затем
   * повторяет действие без поля кода. Ошибка кода — у поля кода, действие тогда не вызывается. Без `verifyCode` ответ
   * MFA_REQUIRED — обычная ошибка формы.
   */
  verifyCode?: VerifyCode;
};

export type ActionForm = {
  pending: boolean;
  /** Общая ошибка формы (текст из ответа сервера) или `null`. */
  error: string | null;
  /** Первое сообщение по каждому полю — в `error` соответствующего поля kit. */
  fieldErrors: Record<string, string>;
  /** Обработчик `<form onSubmit>`: отменяет отправку браузера, берёт поля формы вместе с нажатой кнопкой отправки (её `name=value`) и вызывает действие. */
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** То же для программного вызова с готовыми полями. */
  submit: (data: FormData) => Promise<void>;
  /** Отказ проверки в браузере: ошибки у полей (как с сервера) — фокус на первое, правка поля снимает его ошибку. */
  reject: (fieldErrors: Record<string, string>) => void;
  /** Поле исправлено не вводом, а кнопкой («Оставить прежний»): снять его ошибку, как после правки. */
  clearField: (name: string) => void;
  /** Действие просит код из приложения (MFA_REQUIRED, есть `verifyCode`): показать поле кода (`SecondFactorField`). */
  needsCode: boolean;
  /** Почему просят код — текст ответа сервера; `null`, пока код не нужен. */
  codeReason: string | null;
};

/** Состояние формы, которое меняет отправка: занятость (повтор гасится) и то, что видит человек. */
export type SubmitState = {
  busy: { current: boolean };
  setPending: (pending: boolean) => void;
  setError: (error: string | null) => void;
  setFieldErrors: (fieldErrors: Record<string, string>) => void;
  /** Попросить код из приложения (`reason` — текст сервера) или убрать поле кода (`null`). Нужен только с `verifyCode`. */
  setCodeReason?: (reason: string | null) => void;
};

/**
 * Где форма и как с неё уйти (в браузере — `window.location`); `onPageShow` — подписка на `pageshow` (аргумент —
 * `event.persisted`: страница вернулась из bfcache), возвращает отписку.
 */
export type SubmitEnv = {
  here: () => Here;
  leave: (href: string) => void;
  onPageShow: (listener: (persisted: boolean) => void) => () => void;
  /** Есть ли сеть (в браузере — `navigator.onLine`, по умолчанию так и есть): от этого зависит текст сбоя связи. */
  online?: () => boolean;
  /** Хранилище, перезагрузка и часы для устаревшей вкладки (`handleActionError`); по умолчанию — браузерные. Подменяют тесты. */
  stale?: StaleDeps;
};

/** Через сколько после начала ухода форма снова свободна, если переход так и не состоялся (офлайн, сбой). */
export const LEAVE_TIMEOUT_MS = 10_000;

/**
 * Форма занята, пока страница уходит; если ухода не случилось — освобождается: через LEAVE_TIMEOUT_MS или сразу, когда
 * страница вернулась из bfcache (`pageshow` с `persisted`: кнопку «Назад» нажали после ухода). Освобождение одно.
 */
function holdWhileLeaving(state: SubmitState, env: SubmitEnv): void {
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    clearTimeout(timer);
    unsubscribe();
    state.busy.current = false;
    state.setPending(false);
  };
  const timer = setTimeout(release, LEAVE_TIMEOUT_MS);
  const unsubscribe = env.onPageShow((persisted) => {
    if (persisted) release();
  });
}

/** Поля формы без поля кода: код уходит в проверку, а не в само действие. Исходные поля не меняются. */
function withoutCode(data: FormData): FormData {
  const rest = new FormData();
  for (const [key, value] of data.entries()) if (key !== MFA_CODE_FIELD) rest.append(key, value);
  return rest;
}

/**
 * Код из приложения перед действием (протокол второго фактора): `true` — код принят или его в форме нет, можно вызывать
 * действие; `"leave"` — уход (сессия истекла); `false` — код не принят, ошибка уже у поля кода, действие не вызывается.
 */
async function checkCode(verify: VerifyCode, data: FormData, state: SubmitState, env: SubmitEnv): Promise<boolean | "leave"> {
  const code = data.get(MFA_CODE_FIELD);
  if (typeof code !== "string") return true;
  const outcome = outcomeOf(await verify({ code }), env.here());
  if (outcome.kind === "success") return true;
  if (outcome.kind === "leave") {
    env.leave(outcome.href);
    return "leave";
  }
  // Ошибка кода (неверный, повтор, лимит) — у поля кода; общий текст не дублируется.
  state.setFieldErrors({ [MFA_CODE_FIELD]: outcome.fieldErrors.code ?? outcome.error });
  return false;
}

/**
 * Одна отправка формы (чистая часть useActionForm, без React): вызов действия и разбор ответа. Пока идёт прошлая отправка,
 * новая игнорируется. Уход со страницы — `redirect()` в действии (Next уже ведёт на новый адрес, а обещание вызова
 * отклоняет ошибкой перехода: это не сбой, ошибки нет) или ответ «сессия истекла» / «нужно согласие» (outcomeOf → leave):
 * форма ОСТАЁТСЯ занятой, иначе кнопка ожила бы посреди перехода и второе нажатие вызвало бы действие ещё раз; если переход
 * не состоялся — освобождается (holdWhileLeaving). Прочий сбой — общий текст, форма снова свободна.
 *
 * Протокол второго фактора (`options.verifyCode`): в полях есть код из приложения — сначала его проверка (не принят —
 * ошибка у поля кода, действие не вызывается), затем действие без поля кода. Действие ответило MFA_REQUIRED — форма просит
 * код (`setCodeReason`), общей ошибки нет. Действие после проверки отказало по своей причине или прошло — поле кода
 * убирается (свежий код действует несколько минут).
 */
export async function runSubmit<I, T>(
  action: (input: I) => Promise<ActionResult<T>>,
  options: UseActionFormOptions<I, T>,
  state: SubmitState,
  env: SubmitEnv,
  data: FormData,
): Promise<void> {
  if (state.busy.current) return;
  state.busy.current = true;
  state.setPending(true);
  state.setError(null);
  state.setFieldErrors({});
  let leaving = false;
  try {
    const verify = options.verifyCode;
    let fields = data;
    if (verify) {
      const checked = await checkCode(verify, data, state, env);
      if (checked === "leave") leaving = true;
      if (checked !== true) return;
      fields = withoutCode(data);
      // Код принят, а он одноразовый: поле кода убирается сразу, до действия. Сбой связи на самом действии — повторная
      // отправка идёт без кода (второй шаг уже свежий); понадобится снова — действие опять ответит MFA_REQUIRED.
      if (data.has(MFA_CODE_FIELD)) state.setCodeReason?.(null);
    }
    // Вход проверяет схема действия на сервере, поэтому приведение типа здесь безопасно.
    const input = options.toInput ? options.toInput(fields) : (formDataToInput(fields) as I);
    const result = await action(input);
    if (verify && !result.ok && result.code === "MFA_REQUIRED") {
      state.setCodeReason?.(result.error);
      return;
    }
    if (verify) state.setCodeReason?.(null);
    const outcome = outcomeOf(result, env.here());
    if (outcome.kind === "success") options.onSuccess?.(outcome.data);
    else if (outcome.kind === "leave") {
      leaving = true;
      env.leave(outcome.href);
    } else {
      state.setError(outcome.error);
      state.setFieldErrors(outcome.fieldErrors);
    }
  } catch (e) {
    // `null` — страница уходит: `redirect()` в действии или перезагрузка устаревшей вкладки (кнопка занята до ухода).
    const view = handleActionError(e, { online: env.online?.(), deps: env.stale });
    if (view === null) {
      leaving = true;
      return;
    }
    logger.warn("app.form: action failed", { error: e });
    // Сбой связи (обрыв сети, сервер не ответил): тот же текст, что у окна подтверждения и подписи — «Нет связи…» или
    // «Не удалось отправить…». Устаревшая вкладка, уже перезагружавшаяся только что, — «Сайт обновился…» (FormError
    // рисует к нему кнопку «Обновить»).
    state.setError(view.text);
  } finally {
    if (leaving) holdWhileLeaving(state, env);
    else {
      state.busy.current = false;
      state.setPending(false);
    }
  }
}

/**
 * Состояние формы с Server Action, созданным через `action()` из `@/platform/action`.
 *
 * Форма подключается ТОЛЬКО через `onSubmit`: `<form onSubmit={form.onSubmit}>`. Не `<form action={…}>`: React 19 после
 * завершения такого действия сбрасывает неуправляемые поля формы, и при ошибке проверки человек терял бы введённые
 * телефон или код. `submit(formData)` — для программного вызова. Повторная отправка, пока идёт прошлая, игнорируется. «Сессия
 * истекла» и «нужно согласие» уводят на экран v2 с возвратом (см. `outcomeOf`) и состояния формы не меняют; `redirect()`
 * в самом действии (вход, выбор шага) — уход без ошибки на экране; при уходе форма остаётся занятой (runSubmit). Сбой
 * транспорта (сеть, сервер) — текст сбоя связи (`handleActionError`), подробности в журнале. Устаревшая вкладка (сайт
 * выложен заново) — одна перезагрузка страницы, форма занята до неё; повтор в течение 30 с — «Сайт обновился…».
 *
 * `toInput` по умолчанию не проверяет типы: вход действия — «сырой» объект полей, а разбирает и проверяет его
 * схема действия на сервере (первая строка `action()`).
 *
 * Ошибки у полей: правка поля (событие `input` в форме) снимает его ошибку сразу; после отказа с ошибками у
 * полей фокус и прокрутка — к первому полю с ошибкой (`firstInvalid`), у группы выбора — фокус на первом варианте, а
 * прокрутка к верху группы; один раз на отправку. Экранам свои копии этого не нужны.
 */
export function useActionForm<I, T>(
  action: (input: I) => Promise<ActionResult<T>>,
  options: UseActionFormOptions<I, T> = {},
): ActionForm {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [codeReason, setCodeReason] = useState<string | null>(null);
  // Сколько раз просили код: каждая просьба — фокус в поле кода (после его появления).
  const [asked, setAsked] = useState(0);
  const focusedAsk = useRef(0);
  const busy = useRef(false);
  // Форма, которую отправляли (известна с первой отправки — до неё ошибок нет), и счётчик отказов с ошибками у полей.
  const [formNode, setFormNode] = useState<HTMLFormElement | null>(null);
  const [failures, setFailures] = useState(0);
  const focused = useRef(0);

  // Последние ошибки для обработчика правки (он живёт дольше одной отрисовки).
  const shown = useRef({ error, fieldErrors });
  const clears = useRef(options.clears);
  useEffect(() => {
    shown.current = { error, fieldErrors };
    clears.current = options.clears;
  }, [error, fieldErrors, options.clears]);

  const clearField = useCallback((name: string) => {
    const next = clearedByEdit(shown.current.error, shown.current.fieldErrors, [name, ...(clears.current?.(name) ?? [])]);
    if (next === null) return;
    shown.current = next;
    setError(next.error);
    setFieldErrors(next.fieldErrors);
  }, []);

  // Правка поля снимает его ошибку сразу, не дожидаясь следующей отправки. Слушаем `input` на window, а не на форме:
  // обработчик на форме срабатывает раньше обработчика React у корня, и перерисовка между ними вернула бы управляемому
  // полю прежнее значение (набранное терялось бы). `change` не слушаем: он приходит и при уходе с поля без правки после
  // фокуса к ошибке — ошибка исчезала бы от касания ссылки, а строка под полем сдвигала бы ссылку из-под пальца.
  useEffect(() => {
    if (formNode === null) return;
    const onEdit = (event: Event) => {
      if (!(event.target instanceof Node) || !formNode.contains(event.target)) return;
      const name = fieldNameOf(event.target);
      if (name !== null) clearField(name);
    };
    window.addEventListener("input", onEdit);
    return () => window.removeEventListener("input", onEdit);
  }, [formNode, clearField]);

  // Отказ с ошибками у полей: фокус и прокрутка к первому такому полю — один раз на отправку.
  useEffect(() => {
    if (formNode === null || failures === focused.current) return;
    focused.current = failures;
    const field = firstInvalid(Array.from(formNode.elements) as HTMLInputElement[], fieldErrors);
    // Ошибка группы карточек (радио, плитки) может называться не как радио: тогда она отмечена только на fieldset.
    const target = field ?? formNode.querySelector<HTMLInputElement>("fieldset[aria-describedby] input");
    if (target === null) return;
    target.focus({ preventScroll: true });
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    const group = field === null || target.type === "radio" ? target.closest("fieldset") : null;
    // Группа — верхом под шапку: её ошибка стоит над вариантами, а сама группа бывает выше окна. Поле — по центру окна:
    // не прячется ни под шапкой, ни под доком с кнопкой.
    if (group) group.scrollIntoView({ block: "start", behavior });
    else target.scrollIntoView({ block: "center", behavior });
  }, [failures, fieldErrors, formNode]);

  // Просьба кода: фокус в появившееся поле кода — один раз на просьбу (поле рисует SecondFactorField по needsCode).
  useEffect(() => {
    if (formNode === null || asked === focusedAsk.current) return;
    focusedAsk.current = asked;
    formNode.querySelector<HTMLInputElement>(`[name="${MFA_CODE_FIELD}"]`)?.focus();
  }, [asked, formNode]);

  const state: SubmitState = {
    busy,
    setPending,
    setError,
    setFieldErrors: (next) => {
      setFieldErrors(next);
      if (Object.keys(next).length > 0) setFailures((n) => n + 1);
    },
    setCodeReason: (reason) => {
      setCodeReason(reason);
      if (reason !== null) setAsked((n) => n + 1);
    },
  };
  const env: SubmitEnv = {
    here: () => window.location,
    leave: (href) => window.location.assign(href),
    onPageShow: (listener) => {
      const handler = (event: PageTransitionEvent) => listener(event.persisted);
      window.addEventListener("pageshow", handler);
      return () => window.removeEventListener("pageshow", handler);
    },
  };
  /** Форма из `formRef`: хук узнаёт о ней и без `onSubmit`. */
  const attach = () => {
    const node = options.formRef?.current;
    if (node) setFormNode((current) => current ?? node);
  };
  const submit = (data: FormData): Promise<void> => {
    attach();
    return runSubmit(action, options, state, env, data);
  };
  const reject = (next: Record<string, string>) => {
    attach();
    state.setFieldErrors(next);
  };

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setFormNode(event.currentTarget);
    const submitter = submitterOf(event.nativeEvent);
    void submit(submitter ? new FormData(event.currentTarget, submitter) : new FormData(event.currentTarget));
  }

  return { pending, error, fieldErrors, onSubmit, submit, reject, clearField, needsCode: codeReason !== null, codeReason };
}
