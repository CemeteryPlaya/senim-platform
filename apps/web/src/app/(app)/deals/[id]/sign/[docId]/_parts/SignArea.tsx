"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useReducer, useRef, useState, type Dispatch, type RefObject } from "react";
import { formatTime } from "@/features/format/format";
import { focusTargetAfter, initialSigningState, signingReducer, type SigningAction, type SigningSessionView, type SigningState, type SignMethodChoice } from "@/features/signing/state";
import { deal as dealApp } from "@/i18n/ru/app/deal";
import { kit } from "@/i18n/ru/app/kit";
import { masterSteps } from "@/i18n/ru/app/master-steps";
import type { ConsentDocument } from "@/i18n/ru/consent";
import { ActionDock, Button, ButtonLink, Checkbox, cn, CopyButton, RadioCard, RadioGroup, Section, SignaturePad, Stack, toast, type SignatureValue } from "@/kit";
import type { ActionResult } from "@/platform/action";
import type { Device } from "@/platform/device";
import { FormError } from "../../../../../_shell/FormError";
import { outcomeOf } from "../../../../../_shell/form";
import type { DealSide } from "../../../../../_shell/side";
import { BankConsentText } from "../../../_parts/BankConsentText";
import { completeSigningAction, signByHandAction, startSigningAction } from "../actions";
import { attempt, attemptOver, type Handled } from "./sign-call";
import { appLinkOf, otherName, type SignKind, type StepView } from "./sign-view";

const t = dealApp.sign;
const tc = masterSteps.sign.consent;

export type SignAreaProps = {
  dealId: string;
  documentId: string;
  /** Сторона документа: подпись холста называет её («Подпись покупателя» / «Подпись мастера»). */
  side: DealSide;
  kind: SignKind;
  step: StepView;
  /** Карточка сделки: туда — после подписи, с тостом. */
  dealHref: string;
  device: Device;
  /** Способы ЭЦП: их считает сервер по устройству и провайдеру подписи (`methodsFor`). */
  ecpMethods: readonly SignMethodChoice[];
  /** ФИО из профиля: подставляется в поле «Ввести ФИО» (можно изменить). */
  fullName: string;
  /**
   * Замок согласия для банка (мастер, оферта, своего согласия ещё нет): текст согласия и отметка над подписью; без отметки
   * кнопка подписи отключена, причина — рядом. Отметка уходит вместе с подписью. `null` — замка нет.
   */
  consent: { document: ConsentDocument } | null;
};

/** `gated` — отметка согласия для банка есть на экране. */
function useHandle(dealHref: string, gated: boolean) {
  const router = useRouter();
  return function handle<T>(result: ActionResult<T>): Handled<T> {
    const outcome = outcomeOf(result, window.location);
    if (outcome.kind === "leave") {
      window.location.assign(outcome.href);
      return { kind: "leaving" };
    }
    if (outcome.kind === "error") {
      const agreed = outcome.fieldErrors.agreed;
      const code = result.ok ? {} : { code: result.code };
      if (agreed) {
        // Экран перечитывается на месте: сменилась редакция текста (придёт новая, отметка снята) или отметки на экране нет —
        // страница не смогла прочитать согласие либо оно перестало действовать (придёт отметка).
        if (code.code === "CONFLICT" || !gated) router.refresh();
        return { kind: "error", error: agreed, field: "agreed", ...code };
      }
      // Документ или сделку изменили (заменили редакцию, сменился шаг, вторая вкладка): подписывать здесь больше нечего —
      // тост с причиной и карточка сделки (её главное действие ведёт на действующую редакцию).
      if (!result.ok && result.code === "CONFLICT") {
        toast.error(outcome.error);
        router.push(dealHref);
        return { kind: "leaving" };
      }
      return { kind: "error", error: Object.values(outcome.fieldErrors)[0] ?? outcome.error, ...code };
    }
    return { kind: "ok", data: outcome.data };
  };
}

const DOCK = "[data-action-dock]";

/**
 * `scroll-padding` корня знает шапку компьютера в одну строку; на сколько настоящая выше (вторая строка, крупный шрифт) —
 * элемент с `below-top-bar` получает замером.
 */
function clearTopBar(el: HTMLElement) {
  const bar = document.querySelector("[data-top-bar]")?.getBoundingClientRect().height ?? 0;
  const known = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  el.style.setProperty("--top-bar-extra", `${Math.max(0, bar - known)}px`);
}

/**
 * Текст отказа — в поле зрения, а видимый не двигает экран: QR над ним остаётся на месте. `above-dock` считает док в одну
 * кнопку, а со ссылкой в приложение их две — высоту дока телефона даёт замер. На компьютере док в потоке под текстом:
 * сначала он — текст просит нажать кнопку ещё раз, а не искать её; не хватает места на оба — виден текст.
 */
function showError(box: HTMLElement, device: Device) {
  clearTopBar(box);
  const dock = document.querySelector(DOCK);
  const height = dock?.getBoundingClientRect().height;
  if (height) box.style.setProperty("--underlay-dock", `calc(${height}px + var(--spacing-stack-tight))`);
  if (device === "desktop") dock?.scrollIntoView({ block: "nearest" });
  box.scrollIntoView({ block: "nearest" });
}

/**
 * Ошибка у кнопки подписи — в поле зрения: на телефоне кнопка висит в доке у нижнего края и закрывает конец экрана, где
 * стоит текст ошибки, — экран сдвигается, только если текст не виден, и не дальше нужного (мгновенно, без анимации).
 */
function SignError({ error, device }: { error: string | null | undefined; device: Device }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error && box.current) showError(box.current, device);
  }, [error, device]);
  return (
    <div ref={box} className="below-top-bar empty:hidden mobile:above-dock">
      <FormError error={error ?? null} />
    </div>
  );
}

/** Подпись поставлена целиком (своя часть): тост и карточка сделки. */
function useFinish(kind: SignKind, dealHref: string) {
  const router = useRouter();
  return () => {
    toast(t.signed[kind]);
    router.push(dealHref);
  };
}

/**
 * Шаг подписи документа стороной сделки — как в v1 и по требованиям модуля: сначала подпись от руки (холст или ФИО), затем
 * ЭЦП. Замок согласия для банка (мастер, оферта) — отметка над подписью, без неё кнопка закрыта с объяснением; отказ
 * сервера по отметке — у неё. Одно главное действие шага — в `ActionDock` последним (на телефоне у нижнего края). После подписи от руки экран
 * перечитывается и показывает шаг ЭЦП; после последней своей подписи — карточка сделки с тостом.
 * Шаг — ключ компонента: при смене шага состояние начинается заново.
 */
export function SignArea(props: SignAreaProps) {
  return props.step.kind === "hand" ? <HandStep key="hand" {...props} /> : <EcpStep key="ecp" {...props} />;
}

/** Где человек в подписи: «Шаг 1 из 2: подпись от руки. Затем — ЭЦП» / «Шаг 2 из 2: электронная подпись». */
function StepTitle({ step }: { step: StepView }) {
  if (step.total < 2) return null;
  return <p className="text-body text-ink">{step.kind === "hand" ? t.steps.handFirst : t.steps.ecpSecond}</p>;
}

/**
 * Согласие для банка над подписью (замок мастера): текст с прокруткой и отметка; отказ сервера — у отметки. Отметка стоит
 * выше кнопки, которую нажали: при отказе экран прокручивается к ней, и фокус — на ней.
 */
function ConsentGate({ document: doc, agreed, onChange, error }: { document: ConsentDocument; agreed: boolean; onChange: (agreed: boolean) => void; error: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!error) return;
    box.current?.querySelector("input")?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: "center" });
  }, [error]);
  return (
    <Section title={tc.section}>
      <p className="text-body text-muted">{tc.lead}</p>
      <BankConsentText document={doc} />
      <div ref={box}>
        <Checkbox name="agreed" value="on" label={tc.agree} checked={agreed} onChange={(e) => onChange(e.currentTarget.checked)} {...(error ? { error } : {})} />
      </div>
    </Section>
  );
}

/**
 * Отметка согласия для банка, пока замок есть: что отметил человек и ошибка у отметки. Отметка привязана к редакции текста:
 * экран перечитался с новой редакцией — отметка снята, её нужно поставить заново. Отказ пришёл, а отметки на экране нет —
 * его текст (`unplaced`) стоит у кнопки, пока перечитанный экран не покажет отметку; дальше он у неё.
 */
function useConsentGate(consent: SignAreaProps["consent"]) {
  const [agreedVersion, setAgreedVersion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const agreed = consent !== null && agreedVersion === consent.document.version;
  const setAgreed = (next: boolean) => setAgreedVersion(next && consent ? consent.document.version : null);
  return {
    locked: consent !== null && !agreed,
    /** Поля отметки для действия: только при замке. */
    fields: consent && agreed ? { agreed: "on" as const, version: consent.document.version } : {},
    gate: consent && (
      <ConsentGate
        document={consent.document}
        agreed={agreed}
        error={error}
        onChange={(next) => {
          setAgreed(next);
          setError(null);
        }}
      />
    ),
    unplaced: consent === null ? error : null,
    setError,
  };
}

function HandStep({ dealId, documentId, kind, side, step, dealHref, device, fullName, consent }: SignAreaProps) {
  const router = useRouter();
  const handle = useHandle(dealHref, consent !== null);
  const finish = useFinish(kind, dealHref);
  const reasonId = useId();
  const [value, setValue] = useState<SignatureValue | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const lock = useConsentGate(consent);
  const ready = value !== null && !lock.locked;
  const mistyped = value !== null && typeof value !== "string" && otherName(value.typedName, fullName);
  const reason = lock.locked ? (value === null ? tc.lockedHand : tc.locked) : t.hand.empty;

  async function submit() {
    if (busy.current || !ready || value === null) return;
    setPending(true);
    setError(null);
    lock.setError(null);
    const base = { dealId, documentId, ...lock.fields };
    const input = typeof value === "string" ? { ...base, imageDataUrl: value } : { ...base, typedName: value.typedName };
    // Обрыв сети — отказ с текстом у кнопки: подпись (value) остаётся в холсте, кнопка снова доступна для повтора.
    const out = await attempt(busy, () => signByHandAction(input), handle);
    if (out === null || out.kind === "leaving") return;
    if (out.kind === "error") {
      if (out.field === "agreed") lock.setError(out.error);
      else setError(out.error);
      setPending(false);
      return;
    }
    if (step.ecpAfterHand) {
      // Кнопка остаётся занятой до смены шага: второе нажатие не уходит.
      toast(t.hand.done);
      router.refresh();
      return;
    }
    finish();
  }

  return (
    <>
      {lock.gate}
      <Section title={t.hand.section}>
        <Stack gap="tight">
          <StepTitle step={step} />
          <SignaturePad label={side === "EXECUTOR" ? masterSteps.sign.padLabel : t.hand.padLabel} defaultTypedName={fullName} onChange={setValue} />
          <p role="status" className="text-body text-ink empty:hidden">
            {mistyped && t.hand.otherName(fullName)}
          </p>
          <p className="text-sub text-muted">{t.hand.consent}</p>
          {/* Почему кнопка отключена — рядом с ней, видимым текстом (на телефоне кнопка в доке у нижнего края). */}
          {!ready && (
            <p id={reasonId} className="text-body text-ink">
              {reason}
            </p>
          )}
        </Stack>
        <SignError error={error ?? lock.unplaced} device={device} />
      </Section>
      <ActionDock>
        <Button onClick={submit} pending={pending} disabled={!ready} aria-describedby={ready ? undefined : reasonId}>
          {t.hand.submit[kind]}
        </Button>
      </ActionDock>
    </>
  );
}

/** Экран снова виден: человек вернулся из приложения или с другой вкладки. */
function onScreenVisible(run: () => void): () => void {
  const listener = () => {
    if (document.visibilityState === "visible") run();
  };
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

/**
 * Срок сессии вышел, пока человек ждал: попытка закончена. Пока идёт проверка, срок судит сервер. `deadline` отложен от
 * часов этого же устройства, поэтому неверные часы срок не меняют. Телефон придерживает таймеры скрытой вкладки, поэтому
 * срок сверяется и при возврате на экран — по `Date.now()`: `performance.now()` в части браузеров стоит, пока телефон спит.
 */
function useExpiry(state: SigningState, dispatch: Dispatch<SigningAction>) {
  const at = state.step === "awaiting" ? state.session.deadline : null;
  useEffect(() => {
    if (at === null) return;
    const end = () => dispatch({ type: "ended", error: t.errors.expired });
    const timer = setTimeout(end, Math.max(0, at - Date.now()));
    const unlisten = onScreenVisible(() => {
      if (Date.now() >= at) end();
    });
    return () => {
      clearTimeout(timer);
      unlisten();
    };
  }, [at, dispatch]);
}

/** Человек открыл eGov Mobile по ссылке этой сессии и вернулся на экран: теперь главное — «Я подписал». */
function useAppReturn(sessionId: string | null) {
  const opened = useRef<string | null>(null);
  const [returned, setReturned] = useState<string | null>(null);
  useEffect(() => onScreenVisible(() => setReturned(opened.current)), []);
  return {
    returned: sessionId !== null && returned === sessionId,
    markOpened: () => {
      opened.current = sessionId;
    },
  };
}

/**
 * QR над подсказкой: `nearest` не двигает экран, если всё и так видно; QR — последним: не хватает места на всё — виден код.
 * Компьютер: первым — блок с «Я подписал» (он в потоке под подсказкой); на телефоне док прилип к низу и виден всегда.
 */
function showQrAndHint(qr: HTMLElement, hint: HTMLElement | null, device: Device) {
  clearTopBar(qr);
  if (device === "desktop") document.querySelector(DOCK)?.scrollIntoView({ block: "nearest" });
  hint?.scrollIntoView({ block: "nearest" });
  qr.scrollIntoView({ block: "nearest" });
}

function EcpStep({ dealId, documentId, kind, step, dealHref, device, ecpMethods: methods, consent }: SignAreaProps) {
  const handle = useHandle(dealHref, consent !== null);
  const lock = useConsentGate(consent);
  const reasonId = useId();
  const finish = useFinish(kind, dealHref);
  const [state, dispatch] = useReducer(signingReducer, initialSigningState);
  useExpiry(state, dispatch);
  const hint = useRef<HTMLParagraphElement>(null);
  const topQr = useRef<HTMLImageElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const choice = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  const session = state.step === "awaiting" || state.step === "completing" ? state.session : null;
  const sessionId = session?.sessionId ?? null;
  const appLink = device === "mobile" && session && !session.ready ? appLinkOf(session.mobileLink) : null;
  const app = useAppReturn(sessionId);

  // Началась новая сессия — фокус на подсказку, что делать дальше. Повтор проверки в той же сессии фокус не трогает.
  // Док телефона и шапка компьютера закрывают края окна, а `focus()` считает закрытое видимым — в поле зрения ставит прокрутка.
  useEffect(() => {
    if (!sessionId) return;
    hint.current?.focus({ preventScroll: true });
    if (topQr.current) showQrAndHint(topQr.current, hint.current, device);
    else hint.current?.scrollIntoView({ block: "center" });
  }, [sessionId, device]);
  // Попытка закончилась, и элемент с фокусом (подсказка, ссылка) исчез — фокус на «Начать заново», а не в начало страницы.
  const ended = state.step === "ended";
  useEffect(() => {
    if (ended && document.activeElement === document.body) again.current?.focus({ preventScroll: true });
  }, [ended]);

  // «Выбрать другой способ»: нажатая кнопка исчезла — фокус на выбранном способе.
  const was = useRef(state.step);
  useEffect(() => {
    if (focusTargetAfter(was.current, state.step) === "method") choice.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
    was.current = state.step;
  }, [state.step]);

  async function start(method: SignMethodChoice) {
    if (busy.current) return;
    dispatch({ type: "start" });
    lock.setError(null);
    // Обрыв сети — назад к выбору способа с текстом сбоя; «Подписать» снова доступна.
    const out = await attempt(busy, () => startSigningAction({ dealId, documentId, method, ...lock.fields }), handle);
    if (out === null) return;
    busy.current = false;
    if (out.kind === "leaving") return;
    if (out.kind === "error" && out.field === "agreed") {
      lock.setError(out.error);
      dispatch({ type: "failed", error: "" });
      return;
    }
    dispatch(out.kind === "ok" ? { type: "started", session: { ...out.data, deadline: Date.now() + out.data.expiresInMs } } : { type: "failed", error: out.error });
  }

  async function complete() {
    if (busy.current || state.step !== "awaiting") return;
    const { sessionId } = state.session;
    dispatch({ type: "complete" });
    // Подпись ещё не пришла, сервис недоступен, обрыв сети — снова ожидание в той же сессии; повтор проверки безопасен
    // (сервер на повтор отвечает тем же успехом). Любой другой отказ — попытка закончена, начать заново.
    const out = await attempt(busy, () => completeSigningAction({ dealId, documentId, sessionId }), handle);
    if (out === null || out.kind === "leaving") return;
    if (out.kind === "error") {
      // Отказ по согласию — у отметки: поставил её — текст исчез.
      const agreed = out.field === "agreed";
      if (agreed) lock.setError(out.error);
      dispatch({ type: attemptOver(out) ? "ended" : "failed", error: agreed ? "" : out.error });
      return;
    }
    dispatch({ type: "completed", fullySigned: out.data.fullySigned });
    finish();
  }

  const choosing = state.step === "choose" || state.step === "starting";
  // Замок согласия закрывает только начало подписи; начатую сессию он уже пропустил.
  const locked = choosing && lock.locked;
  return (
    <>
      {lock.gate}
      <Section title={t.ecp.section}>
        <Stack gap="tight">
          <StepTitle step={step} />
          {choosing && (
            <div ref={choice}>
              {methods.length === 1 ? (
                <p className="text-body text-muted">{device === "mobile" ? t.ecp.phoneMethod : t.ecp.computerMethod}</p>
              ) : (
                <RadioGroup legend={t.ecp.methodLegend}>
                  {methods.map((m) => (
                    <RadioCard
                      key={m}
                      name="sign-method"
                      value={m}
                      label={t.ecp.methods[m].label}
                      description={t.ecp.methods[m].description}
                      checked={state.method === m}
                      disabled={state.step === "starting"}
                      onChange={() => dispatch({ type: "method", method: m })}
                    />
                  ))}
                </RadioGroup>
              )}
              {/* Область объявления стоит до текста (пустая места не занимает): иначе программа чтения его пропустит. */}
              <div role="status">{state.step === "starting" && <SlowStart />}</div>
            </div>
          )}
          {session && <Awaiting session={session} phone={device === "mobile"} appLink={appLink} hint={hint} topQr={topQr} />}
        </Stack>
        {locked && (
          <p id={reasonId} className="text-body text-ink">
            {tc.locked}
          </p>
        )}
        <SignError error={state.step === "choose" || state.step === "awaiting" || state.step === "ended" ? state.error || lock.unplaced : null} device={device} />
      </Section>
      <ActionDock>
        {/* Порядок кнопок постоянный: после возврата из приложения меняется только то, какая из двух главная. */}
        {appLink && (
          <ButtonLink href={appLink} target="_blank" rel="noopener noreferrer" prefetch={false} variant={app.returned ? "quiet" : "primary"} onClick={app.markOpened}>
            {t.ecp.openApp}
            <span className="sr-only">{` (${kit.externalHint})`}</span>
          </ButtonLink>
        )}
        {choosing || state.step === "done" ? (
          <Button
            onClick={() => state.step === "choose" && !locked && void start(state.method)}
            pending={state.step !== "choose"}
            disabled={locked}
            aria-describedby={locked ? reasonId : undefined}
          >
            {t.ecp.start[kind]}
          </Button>
        ) : state.step === "ended" ? (
          <Button ref={again} onClick={() => void start(state.method)}>
            {t.ecp.restart}
          </Button>
        ) : (
          <Button variant={appLink && !app.returned ? "quiet" : "primary"} onClick={complete} pending={state.step === "completing"}>
            {t.ecp.check}
          </Button>
        )}
        {/* Выбрать другой способ — только когда способов больше одного (на телефоне и при SIGEX способ один). */}
        {(state.step === "awaiting" || state.step === "ended") && methods.length > 1 && (
          <Button variant="quiet" onClick={() => dispatch({ type: "reset" })}>
            {t.ecp.other}
          </Button>
        )}
      </ActionDock>
    </>
  );
}

const SLOW_START_MS = 2_000;

/** Начало затянулось (документ загружается в сервис подписи): чего ждём. При быстром ответе строка не мелькает. */
function SlowStart() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_START_MS);
    return () => clearTimeout(timer);
  }, []);
  return slow ? <p className="pt-2 text-body text-ink">{t.ecp.preparing}</p> : null;
}

function hintOf(session: SigningSessionView, phone: boolean, appLink: string | null): string {
  if (session.ready) return t.ecp.readyHint;
  if (appLink) return t.ecp.appHint;
  // SIGEX не дал годной ссылки: свой экран этим же телефоном не отсканировать. У мока ссылки нет никогда.
  if (phone && session.provider === "sigex") return t.ecp.otherDeviceHint;
  return session.method === "EGOV_QR" ? t.ecp.qrHint : t.ecp.ncalayerHint;
}

/**
 * Подпись начата: что сделать и до какого времени. Компьютер — QR. Телефон со ссылкой в приложение — сначала подсказка
 * (главная кнопка — в доке), ниже запасной путь: ссылка в буфер и QR поменьше для другого устройства. Подпись уже
 * поставлена (`ready`) — ни QR, ни срока: осталось проверить. `topQr` — QR, когда он стоит над подсказкой.
 */
function Awaiting({
  session,
  phone,
  appLink,
  hint,
  topQr,
}: {
  session: SigningSessionView;
  phone: boolean;
  appLink: string | null;
  hint: RefObject<HTMLParagraphElement | null>;
  topQr: RefObject<HTMLImageElement | null>;
}) {
  const qr = session.method === "EGOV_QR" && !session.ready && session.qrImage;
  const image = qr && (
    // QR — картинка data:image/png от сервера; оптимизатор изображений для data URL не нужен. Светлая подложка QR —
    // часть картинки (сканер читает тёмное на светлом в обеих темах).
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={appLink ? undefined : topQr}
      src={qr}
      alt={t.ecp.qrAlt}
      width={288}
      height={288}
      className={appLink ? "size-qr self-start rounded-field" : "below-top-bar size-72 self-start rounded-field"}
    />
  );
  return (
    <Stack gap="tight">
      {!appLink && image}
      <p ref={hint} tabIndex={-1} className={cn("text-body text-ink outline-none", image && !appLink && "mobile:above-dock")}>
        {hintOf(session, phone, appLink)}
      </p>
      {!session.ready && <p className="text-body text-ink">{t.ecp.expiresAt(formatTime(session.expiresAt))}</p>}
      {appLink && (
        <>
          <p className="text-body text-muted">{t.ecp.appFallback}</p>
          {/* Подпись — часть кнопки: нажатие на слова тоже копирует. */}
          <label className="flex min-h-control cursor-pointer items-center gap-1 self-start text-body text-ink">
            {t.ecp.copyLink}
            <CopyButton value={appLink} label={t.ecp.copyLink} />
          </label>
          {image}
        </>
      )}
    </Stack>
  );
}
