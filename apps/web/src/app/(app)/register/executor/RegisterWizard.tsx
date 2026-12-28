"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { masterRegister } from "@/i18n/ru/app/master-register";
import { ActionDock, Button, ButtonLink, Notice, Stack, toast, WizardHeader } from "@/kit";
import type { Device } from "@/platform/device";
import { FormError } from "../../_shell/FormError";
import { useActionForm } from "../../_shell/form";
import { forgetMasterChoiceAction, registerMasterAction } from "./actions";
import { readSaved, writeSaved } from "./_parts/draft-storage";
import { errorsOf, firstInvalidStep, stepIssues, stepOfField, STEP_FIELDS, STEPS, type AnswerField, type Answers, type RegisterStep } from "./_parts/schema";
import { addEmailHref, afterStep, backOf, prefillSigner, reachableStep, refreshAfterFailure, restoreAnswers, retypeNotice, stepHref, typedBefore, type Origin } from "./_parts/steps";
import { CheckSummary, FormFields, NameFields, PlaceFields, StepExplain, type StepErrors } from "./RegisterSteps";

const t = masterRegister;

/** id формы шага: кнопка дока стоит вне формы и связана с ней атрибутом `form`. */
const FORM = "master-register";

type Props = {
  /** Шаг из адреса (`?step=`); без шага — первый. */
  step: RegisterStep | null;
  /** Начальные значения: пустая анкета или, после отказа, прежние форма работы и наименование. */
  initial: Answers;
  origin: Origin;
  /** Повторная анкета после отказа: причина отказа (плашкой на первом и последнем шаге) или `null`. */
  rejectReason?: string | null;
  /** Последние 4 цифры ИИН личности, если он уже записан (самозанятый и ИП работают по нему). */
  ownIinLast4: string | null;
  /** ИИН личности ещё нет: самозанятый и ИП вводят свой ИИН на шаге названия. */
  needsOwnIin: boolean;
  /** Записанный ИИН ещё можно заменить (ADR-021): рядом с 4 цифрами — «Указать другой ИИН». */
  canChangeIin: boolean;
  /** ФИО личности (если записано): подставляется в наименование самозанятого и владельца ИП. */
  fullName: string | null;
  /** Почта подтверждена: без неё «Дальше» с первого шага ведёт на экран почты, а дальше первого шага анкета не открывается. */
  emailVerified: boolean;
  /** Адрес подтверждённой почты для строки «Почта»; `null` — нет почты или адрес не прочитать. */
  email: string | null;
  /** Покупатель становится мастером: пояснение на первом шаге. */
  keepsBuyer: boolean;
  /** Правило «мастер не заказывает» включено (ADR-023): на первом шаге — что новых заказов с этого номера не будет. */
  noNewOrders: boolean;
  /** Анкета — дом человека (мастер без профиля, идущий к профилю мастера): на первом шаге нет «Назад» на главную. */
  isHome: boolean;
  /** Покупатель идёт к профилю мастера по выбору «Я мастер»: на первом шаге — выход «Я хочу заказать мебель». */
  becomingMaster: boolean;
  /** Ключ черновика в хранилище вкладки (`draftKey`). */
  storageKey: string;
  device: Device;
};

/**
 * Анкета мастера: четыре шага одного адреса (`?step=form|name|place|check`). Ответы живут в памяти страницы: переход между
 * шагами — по адресу той же страницы (как вход), состояние клиентского компонента сохраняется; «Назад» шапки и «Назад»
 * браузера ведут на прошлый шаг. Перезагрузку переживает всё, кроме своего ИИН, БИН и ИИН директора (их нет ни в адресе,
 * ни в хранилище вкладки). Шаг дальше первого незаполненного не открывается — адрес заменяется на него.
 *
 * «Дальше» проверяет шаг той же проверкой, что и сервер (ошибки сразу у полей, фокус на первое поле с ошибкой). Последний
 * шаг отправляет анкету целиком (`registerMasterAction`); ошибки сервиса приходят у полей — анкета открывает шаг с первой из
 * них. Повторное нажатие, пока идёт отправка, гасит `useActionForm`; сервер на повтор отвечает экраном статуса.
 *
 * Почта — условие отправки, её просят сразу после первого шага: номера ещё не введены, и ИИН не вводится дважды. «Добавить
 * почту» на последнем шаге остаётся для почты, снятой в другой вкладке, и до восстановления ответов.
 */
export function RegisterWizard({
  step: requested,
  initial,
  origin,
  rejectReason = null,
  ownIinLast4,
  needsOwnIin,
  canChangeIin,
  fullName,
  emailVerified,
  email,
  keepsBuyer,
  noNewOrders,
  isHome,
  becomingMaster,
  storageKey,
  device,
}: Props) {
  const router = useRouter();
  const [typedAnswers, setAnswers] = useState(initial);
  const [restored, setRestored] = useState(false);
  /** Номера, введённые до перезагрузки: в хранилище только их имена, на шаге 2 — плашка «введите снова». */
  const [typed, setTyped] = useState<readonly AnswerField[]>([]);
  /** Свой ИИН вводят взамен записанного: поле открыто кнопкой «Указать другой ИИН» или в нём уже набирали. */
  const [replacing, setReplacing] = useState(false);
  const replacingIin = canChangeIin && replacing;
  // Поле своего ИИН на экране — пустым его не оставить: человек, открывший поле, ждёт, что номер сменится. Поля нет
  // (записан, менять нельзя) — набранное раньше не отправляется: исправить его было бы негде.
  const asksIin = needsOwnIin || replacingIin;
  const ownIin = asksIin ? typedAnswers.ownIin : "";
  const answers = useMemo(() => ({ ...typedAnswers, ownIin }), [typedAnswers, ownIin]);
  const formEl = useRef<HTMLFormElement>(null);
  // Ошибки проверки в браузере и ответа сервера — одни (`form.fieldErrors`): фокус на первое поле и снятие ошибки при
  // правке поля делает useActionForm.
  const form = useActionForm(refreshAfterFailure(registerMasterAction, () => router.refresh()), { formRef: formEl, toInput: () => answers });

  // Восстановление после гидратации, в следующем кадре: на сервере хранилища нет, и подставь его первый проход — разметка
  // разошлась бы с серверной.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const saved = readSaved(storageKey);
      if (saved !== null) {
        setAnswers((current) => restoreAnswers(current, saved));
        const before = typedBefore(saved);
        setTyped(before);
        // Меняли ИИН и перезагрузили: поле снова открыто с «введите снова» — иначе анкета молча ушла бы с прежним.
        setReplacing(before.includes("ownIin"));
      }
      setRestored(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [storageKey]);

  // «Назад» браузера с экрана почты показывает прежний ответ сервера: почта уже подтверждена, а «Дальше» снова увело бы на
  // неё. Черновик есть — человек здесь не впервые: состояние почты спрашиваем заново.
  useEffect(() => {
    if (!emailVerified && readSaved(storageKey) !== null) router.refresh();
  }, [emailVerified, storageKey, router]);

  // Каждое изменение — в хранилище. Отправка черновик не стирает: ответ может увести на вход или перезагрузить страницу.
  // Забывает его экран статуса, когда анкета принята (ForgetDraft).
  useEffect(() => {
    if (restored) writeSaved(storageKey, answers, typed);
  }, [answers, typed, restored, storageKey]);

  const wanted = STEPS.indexOf(requested ?? "form");
  const index = restored ? reachableStep(wanted, answers, asksIin, emailVerified) : wanted;
  const step = STEPS[index];

  // Шаг дальше незаполненного (перезагрузка без БИН, чужая ссылка, «Назад» с экрана почты) — адрес приводится к открытому шагу.
  useEffect(() => {
    if (restored && index < wanted) router.replace(stepHref(STEPS[index]));
  }, [restored, index, wanted, router]);

  // Ошибки у полей (сервис или проверка всей анкеты на последнем шаге): открыть шаг первой из них, если это не текущий.
  const serverErrors = form.fieldErrors;
  useEffect(() => {
    const first = Object.keys(serverErrors)
      .map(stepOfField)
      .filter((s): s is RegisterStep => s !== null)
      .sort((x, y) => STEPS.indexOf(x) - STEPS.indexOf(y))[0];
    if (first && first !== step) router.push(stepHref(first));
    // Только когда ошибки появились: уход человека на другой шаг не возвращает его к ним.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverErrors, router]);

  const root = useRef<HTMLDivElement>(null);
  // Смена шага — фокус на поле с ошибкой (если пришли сюда за ней), иначе на выбранную карточку или первое поле нового шага;
  // на шаге без полей — на заголовок (первый показ — без фокуса).
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    const field =
      root.current?.querySelector<HTMLElement>('form [aria-invalid="true"], form fieldset[aria-describedby] input') ??
      root.current?.querySelector<HTMLElement>("form input:checked") ??
      root.current?.querySelector<HTMLElement>("form input");
    if (field) return field.focus();
    const heading = root.current?.querySelector<HTMLElement>("h1");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus();
  }, [step]);
  const errors: StepErrors = answerErrors(serverErrors);

  function change(field: AnswerField, value: string) {
    setAnswers((current) => ({ ...current, [field]: value }));
    // Первый ИИН уже мог записаться, а отказал следующий шаг: поле с набранным остаётся, а не сменяется 4 цифрами.
    if (field === "ownIin") setReplacing(true);
  }

  /** «Оставить прежний»: набранного как не было. */
  function keepIin() {
    setReplacing(false);
    setAnswers((current) => ({ ...current, ownIin: "" }));
    setTyped((current) => current.filter((field) => field !== "ownIin"));
    form.clearField("ownIin");
  }

  /** Проверка шага; ошибки — у полей и фокус на первое. */
  function check(at: RegisterStep): boolean {
    const issues = stepIssues(at, answers, asksIin);
    if (issues.length === 0) return true;
    form.reject(errorsOf(issues));
    return false;
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step !== "check") {
      if (!check(step)) return;
      if (step === "form") setAnswers((current) => prefillSigner(current, fullName));
      router.push(afterStep(step, emailVerified));
      return;
    }
    // Последний шаг: без почты не отправляется (главное действие тогда — ссылка «Добавить почту»); сначала вся анкета,
    // ошибка — на шаг с ней.
    if (!emailVerified) return;
    const firstBad = firstInvalidStep(answers, asksIin);
    if (firstBad < STEPS.length - 1) {
      form.reject(errorsOf(stepIssues(STEPS[firstBad], answers, asksIin)));
      return;
    }
    void form.submit(new FormData());
  }

  const fields = { answers, errors, onChange: change };
  const retype = step === "name" ? retypeNotice(answers, typed, asksIin) : null;
  return (
    // Компьютер — одна колонка формы не шире 560 px по центру; телефон — кнопка в доке над панелью вкладок.
    <div ref={root} className="desktop:mx-auto desktop:max-w-narrow">
      <Stack gap="section">
        <Stack gap="tight">
          <WizardHeader step={index + 1} total={STEPS.length} title={t.steps[step]} back={backOf(step, origin, isHome)} />
          {step === "form" && (keepsBuyer || noNewOrders) && (
            <p className="text-body text-ink">{[keepsBuyer && t.form.keepsBuyer, noNewOrders && t.form.noNewOrders].filter(Boolean).join(" ")}</p>
          )}
          {step === "form" && <StepExplain kind="form" device={device} />}
          {step === "name" && <StepExplain kind="name" device={device} />}
          {step === "place" && <p className="text-body text-muted">{t.place.lead}</p>}
          {step === "check" && <p className="text-body text-muted">{t.check.lead}</p>}
        </Stack>
        {origin === "status" && (step === "form" || step === "check") && (
          <Notice tone="warn" title={t.status.rejected.againTitle}>
            <p>{rejectReason ? t.status.rejected.reason(rejectReason) : t.status.rejected.noReason}</p>
          </Notice>
        )}
        {retype && <Notice tone="info">{retype}</Notice>}
        <form id={FORM} ref={formEl} method="post" onSubmit={onSubmit} noValidate>
          <Stack gap="section">
            {step === "form" && <FormFields {...fields} />}
            {step === "name" && <NameFields {...fields} ownIinLast4={ownIinLast4} replace={canChangeIin ? { open: replacingIin, onOpen: () => setReplacing(true), onKeep: keepIin } : undefined} />}
            {step === "place" && <PlaceFields {...fields} />}
            {step === "check" && <CheckSummary answers={answers} ownIinLast4={ownIinLast4} email={emailVerified ? (email ?? undefined) : null} />}
            <FormError error={form.error} atField={hasFieldError(serverErrors)} />
          </Stack>
        </form>
        {/* Выход для передумавшего — под вариантами ответа, а не между вопросом и ответами. */}
        {step === "form" && becomingMaster && <OrderFirst />}
        <ActionDock>
          {/* Шаг проверки без почты: одно главное действие — к почте (после подтверждения — снова сюда), а не отправка. */}
          {step === "check" && !emailVerified ? (
            <ButtonLink href={addEmailHref("check")}>{t.check.addEmail}</ButtonLink>
          ) : (
            <Button type="submit" form={FORM} pending={form.pending}>
              {step === "check" ? t.submit : t.next}
            </Button>
          )}
        </ActionDock>
      </Stack>
    </div>
  );
}

/**
 * «Я хочу заказать мебель»: выход для покупателя, который передумал регистрироваться сейчас (свобода выбора — в анкете не
 * застревают). Тихая кнопка по левой линии, как текстовая ссылка (`flush`, 48 px): переход меняет cookie выбора, поэтому
 * это действие, а не ссылка. Сбой — тостом.
 */
function OrderFirst() {
  const [pending, startTransition] = useTransition();
  const leave = () =>
    startTransition(async () => {
      const res = await forgetMasterChoiceAction({});
      if (!res.ok) toast.error(res.error);
    });
  // Обёртка: в колонке Stack кнопка иначе растянулась бы на всю ширину, и подпись встала бы по центру.
  return (
    <div>
      <Button variant="quiet" flush pending={pending} onClick={leave}>
        {t.orderFirst}
      </Button>
    </div>
  );
}

const ANSWER_FIELDS = new Set<string>(Object.values(STEP_FIELDS).flat());

/** Ошибки у полей анкеты (ответ сервиса и проверка шага). */
function answerErrors(errors: Record<string, string>): StepErrors {
  return Object.fromEntries(Object.entries(errors).filter(([field]) => ANSWER_FIELDS.has(field)));
}

/** Текст общей ошибки уже стоит у поля анкеты — второй раз его не показывать. */
const hasFieldError = (serverErrors: Record<string, string>): boolean => Object.keys(serverErrors).some((field) => ANSWER_FIELDS.has(field));
