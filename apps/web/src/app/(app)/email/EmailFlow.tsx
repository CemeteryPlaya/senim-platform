"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { onboarding } from "@/i18n/ru/app/onboarding";
import { profile } from "@/i18n/ru/app/profile";
import { ActionDock, Button, CodeField, EmailField, Explain, HiddenField, Notice, PageTitle, Stack, TextLink } from "@/kit";
import type { Device } from "@/platform/device";
import { FormError } from "../_shell/FormError";
import { useActionForm } from "../_shell/form";
import { ResendCode } from "../_shell/ResendCode";
import { ShownCode } from "../_shell/ShownCode";
import { requestEmailCodeAction, verifyEmailCodeAction } from "./actions";
import { EMAIL_RESEND_SECONDS, emailStepHref, type EmailStep } from "./steps";

const t = onboarding.email;
const c = profile.emailChange;

/**
 * id форм: кнопки стоят вне форм и связаны с ними атрибутом `form`. У всех форм `method="post"`: нажатие до загрузки
 * JavaScript отправит форму браузером — методом GET адрес почты и код оказались бы в адресе страницы (и в журналах).
 */
const FORM = {
  address: "email-address",
  code: "email-code",
  resend: "email-resend",
} as const;

/** Ответ запроса кода: адрес, код заглушки писем; `alreadySent` — новый код не выдан (раньше минуты), действует прежний. */
type SentData = { email: string; shownCode: string | null; alreadySent: boolean };

/** Плашка под заголовком шага кода: новый код отправлен повторно или код уже был отправлен раньше. */
type SentNotice = "none" | "resent" | "alreadySent";

/** Код отправлен: адрес для показа и повторной отправки, код заглушки писем (если есть), когда можно запросить новый. */
type Sent = {
  email: string;
  shownCode: string | null;
  retryAt: number;
  notice: SentNotice;
};

/** «Назад» экрана: туда, откуда пришли (`next`), по умолчанию — «Контакты» профиля. */
export type Back = { href: string; label: string };

type Props = {
  /** Шаг из адреса страницы. */
  step: EmailStep;
  /** Куда вернуться после подтверждения (уже проверен safeNext); null — «Контакты» профиля. */
  next: string | null;
  /** «Назад» в шапке. */
  back: Back;
  /** Почта уже подтверждена: экран смены («Новая почта»), иначе — первый ввод. */
  change?: boolean;
  device: Device;
};

/** Шапка экрана: «Назад» и заголовок (один `<h1>`); счётчика шагов нет — почта не шаг входа. */
function Header({ back, title }: { back: Back; title: string }) {
  return <PageTitle title={title} back={back} />;
}

/**
 * Что показать после ответа запроса кода. Код уже был отправлен (`alreadySent`): тому же адресу в этой странице — прежний
 * код заглушки остаётся; после перезагрузки прежний адрес неизвестен — кода на экране нет, он в письме. Отсчёт повторной
 * отправки — полный интервал: сервис не сообщает, сколько осталось.
 */
export function sentAfter(previous: Sent | null, data: SentData, resent: boolean, now: number): Sent {
  const shownCode = data.alreadySent ? (previous?.email === data.email ? previous.shownCode : null) : data.shownCode;
  const notice: SentNotice = data.alreadySent ? "alreadySent" : resent ? "resent" : "none";
  return { email: data.email, shownCode, retryAt: now + EMAIL_RESEND_SECONDS * 1000, notice };
}

/**
 * Почта — два шага на одной странице: адрес, затем код из письма. Как у входа: шаг задаёт адрес страницы (`?step=code`),
 * а адрес почты и сведения об отправленном коде живут только здесь, в памяти страницы, — в адрес страницы, cookie и
 * журналы они не попадают. Шаг кода без отправленного кода (перезагрузка) — снова шаг адреса; если код этому адресу уже
 * отправлен (запрос раньше минуты), повторный «Получить код» ведёт обратно на шаг кода с пояснением, а не в тупик.
 * При смене шага фокус переходит на первое поле нового шага.
 */
export function EmailFlow({ step: requested, next, back, change = false, device }: Props) {
  const router = useRouter();
  const [sent, setSent] = useState<Sent | null>(null);
  const step: EmailStep = requested === "code" && sent === null ? "address" : requested;

  useEffect(() => {
    if (requested === "code" && sent === null) router.replace(emailStepHref("address", next));
  }, [requested, sent, next, router]);

  const root = useRef<HTMLDivElement>(null);
  const focusField = () => root.current?.querySelector<HTMLInputElement>('input:not([type="hidden"])')?.focus();
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    focusField();
  }, [step]);

  return (
    // Компьютер: одна узкая колонка по центру (ширина Narrow), как у остальных шагов.
    <div ref={root} className="desktop:mx-auto desktop:max-w-narrow">
      {step === "address" && (
        <AddressStep
          next={next}
          back={back}
          change={change}
          device={device}
          email={sent?.email}
          onSent={(data) => {
            setSent((previous) => sentAfter(previous, data, false, Date.now()));
            // Шаг кода — на месте шага адреса: после подтверждения «Назад» браузера не вернёт на экран почты.
            router.replace(emailStepHref("code", next));
          }}
        />
      )}
      {step === "code" && sent !== null && (
        <CodeStep
          next={next}
          back={back}
          device={device}
          sent={sent}
          onResent={(data) => {
            setSent((previous) => sentAfter(previous, data, true, Date.now()));
            // Кнопка повтора сменилась строкой отсчёта — фокус на поле кода, а не в никуда.
            focusField();
          }}
        />
      )}
    </div>
  );
}

type AddressProps = {
  next: string | null;
  back: Back;
  change?: boolean;
  device: Device;
  /** Адрес, на который уже отправляли код в этой странице («Изменить адрес» возвращает его в поле). */
  email: string | undefined;
  onSent: (data: SentData) => void;
};

/**
 * Отказ шага адреса после ответа «код уже отправлен»: в этой странице код уходил на другой адрес — шаг кода «для этого
 * адреса» был бы неправдой (действующий код у прежнего адреса), поэтому ошибка у поля, а не переход. Иначе `null`.
 * Сервис сам различает адреса (email_code_already_sent только для адреса действующего кода); это вторая защита.
 */
export function refusalAfter(shown: string | undefined, data: SentData): string | null {
  return data.alreadySent && shown !== undefined && shown !== data.email ? t.errors.otherAddress : null;
}

/**
 * Шаг 1: адрес. Ошибка формата и «код уже отправлен на другой адрес» — у поля, лимиты — общей плашкой; зачем почта — по
 * нажатию (Explain).
 */
export function AddressStep({ next, back, change = false, device, email, onSent }: AddressProps) {
  const [refused, setRefused] = useState<string | null>(null);
  const form = useActionForm(requestEmailCodeAction, {
    onSuccess: (data) => {
      const refusal = refusalAfter(email, data);
      setRefused(refusal);
      if (refusal === null) onSent(data);
    },
  });
  const fieldError = form.fieldErrors.email ?? (form.pending ? undefined : (refused ?? undefined));
  return (
    <Stack gap="section">
      <Stack gap="tight">
        <Header back={back} title={change ? c.addressTitle : t.address.title} />
        <p className="text-body text-muted">{change ? c.addressLead : t.address.lead}</p>
        {/* Кнопка пояснения встаёт по левой линии текста, а не по центру растянутой колонки. */}
        <div>
          <Explain label={t.explain.label} title={t.explain.title} device={device}>
            <p>{t.explain.body}</p>
          </Explain>
        </div>
      </Stack>
      <form id={FORM.address} method="post" onSubmit={form.onSubmit} noValidate>
        <Stack gap="section">
          <EmailField label={t.address.label} labelHidden name="email" maxLength={254} defaultValue={email} error={fieldError} />
          <HiddenField name="next" value={next ?? ""} />
          <FormError error={form.error} atField={Boolean(form.fieldErrors.email)} />
        </Stack>
      </form>
      <ActionDock>
        <Button type="submit" form={FORM.address} pending={form.pending}>
          {t.address.submit}
        </Button>
      </ActionDock>
    </Stack>
  );
}

type CodeProps = {
  next: string | null;
  back: Back;
  device: Device;
  sent: Sent;
  onResent: (data: SentData) => void;
};

/**
 * Шаг 2: код из письма. Порядок: поле кода → главная «Подтвердить» → строка повторной отправки → «Изменить адрес».
 * На телефоне главная кнопка — в доке у нижнего края (док — последний ребёнок колонки), поэтому повтор и ссылка стоят
 * сразу под полем; на компьютере док в потоке — повтор и ссылка ниже него. Неверный, устаревший код и исчерпанные
 * попытки — у поля, лимиты — плашкой.
 */
export function CodeStep({ next, back, device, sent, onResent }: CodeProps) {
  const code = useActionForm(verifyEmailCodeAction);
  const resend = useActionForm(requestEmailCodeAction, { onSuccess: onResent });

  const dock = (
    <ActionDock>
      <Button type="submit" form={FORM.code} pending={code.pending}>
        {t.code.submit}
      </Button>
    </ActionDock>
  );
  const secondary = (
    <div>
      <ResendCode
        key={sent.retryAt}
        until={sent.retryAt}
        form={FORM.resend}
        pending={resend.pending}
        label={t.code.resend}
        waitLabel={t.code.resendIn}
      />
      <TextLink href={emailStepHref("address", next)}>{t.code.changeEmail}</TextLink>
    </div>
  );

  return (
    <Stack gap="section">
      <Stack gap="tight">
        <Header back={back} title={t.code.title} />
        {/* Длинный адрес без пробелов переносится, а не растягивает экран вбок. */}
        <p className="text-body text-muted wrap-anywhere">{t.code.sentTo(sent.email)}</p>
      </Stack>
      <Stack gap="section">
        {sent.notice === "alreadySent" && (
          <Notice tone="info" live>
            {t.code.alreadySent}
          </Notice>
        )}
        {sent.shownCode && (
          <ShownCode codeLine={t.code.shownCode(sent.shownCode)} />
        )}
        {/* Одна строка колонки: форма повтора пустая (только адрес) и не должна давать лишний зазор. */}
        <div>
          <form id={FORM.code} method="post" onSubmit={code.onSubmit} noValidate>
            <CodeField label={t.code.label} labelHidden name="code" error={code.fieldErrors.code} autoFocus autoSubmit />
            {/* Подтверждается ровно этот адрес (identity сверяет его с адресом действующего кода). */}
            <HiddenField name="email" value={sent.email} />
            <HiddenField name="next" value={next ?? ""} />
          </form>
          <form id={FORM.resend} method="post" onSubmit={resend.onSubmit} noValidate>
            <HiddenField name="email" value={sent.email} />
            <HiddenField name="next" value={next ?? ""} />
          </form>
        </div>
        <FormError error={code.error} atField={Boolean(code.fieldErrors.code)} />
        <FormError error={resend.error} />
        {sent.notice === "resent" && !resend.error && (
          <Notice tone="info" live>
            {t.code.resent}
          </Notice>
        )}
      </Stack>
      {device === "desktop" ? (
        <>
          {dock}
          {secondary}
        </>
      ) : (
        <>
          {secondary}
          {dock}
        </>
      )}
    </Stack>
  );
}
