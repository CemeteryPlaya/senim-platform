"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { companyMailto } from "@/config/company";
import { deal as dealApp } from "@/i18n/ru/app/deal";
import type { ConsentDocument } from "@/i18n/ru/consent";
import { ActionDock, Button, Card, Checkbox, CopyButton, HiddenField, Section, Stack, TextLink, toast } from "@/kit";
import type { ActionResult } from "@/platform/action";
import { FormError } from "../../../../_shell/FormError";
import { useActionForm } from "../../../../_shell/form";
import { BankConsentText as ConsentText } from "../../_parts/BankConsentText";
import { giveBankConsentAction, payAction, type PayOutcome } from "../actions";
import { isAgreed, paidToast, payLabel } from "./pay-view";

const t = dealApp.pay;
const PAY_FORM = "pay-form";
const CONSENT_FORM = "bank-consent-form";

export type PayFormProps = {
  dealId: string;
  /** Карточка сделки: туда — после оплаты, с тостом. */
  dealHref: string;
  /** «К оплате» строкой (итог сметы модуля, уже через `formatMoney`). */
  amount: string;
  /** Оплата переводом через платёжного партнёра (`deal.paymentProvider === "MANUAL"`): адрес PDF оферты (или `null`, если его нет). */
  manual: { offerHref: string | null; copy: { amount: string; purpose: string } } | null;
  /** Своё согласие на передачу данных банку по этой сделке уже дано (`bankConsentState().mine`). */
  consentGiven: boolean;
  /** Текст согласия — `consentDocument("BANK_TRANSFER")`: его редакцию сервер сверяет с текущей. */
  document: ConsentDocument;
  /** Мастер своё согласие дал (`bankConsentState().other`): иначе оплата закрыта. */
  masterReady: boolean;
};

/** Ответ CONFLICT (сделку или текст согласия изменили): экран перечитывается — ворота уведут, если платить уже не нужно. */
function refreshOnConflict<T>(result: ActionResult<T>, refresh: () => void): ActionResult<T> {
  if (!result.ok && result.code === "CONFLICT") refresh();
  return result;
}

function ConsentGiven() {
  return (
    <Card>
      <Stack gap="tight">
        <p className="text-headline text-ink">{t.consent.given}</p>
        <p className="text-body text-muted">{t.consent.givenBody}</p>
      </Stack>
    </Card>
  );
}

/** Ручной провайдер: что сделает кнопка и как передумать — до согласия и нажатия; ссылка на почту поддержки, сумма и назначение, PDF оферты. */
function ManualHint({ amount, offerHref, copy }: { amount: string; offerHref: string | null; copy: { amount: string; purpose: string } }) {
  const m = t.manual;
  return (
    <Card>
      <Stack gap="tight">
        <p className="text-body text-ink">{m.hint(amount)}</p>
        <p className="text-body text-ink">{m.changedMind}</p>
        <div>
          <TextLink href={companyMailto}>{m.support}</TextLink>
        </div>
        {/* Без выдуманных реквизитов: копируются только сумма и назначение платежа (номер сделки и оферты — из данных; ручной провайдер ничего в банк не передаёт, это текст для самого перевода); получатель и счёт подсказывает поддержка. */}
        <dl className="flex flex-col">
          {[
            { label: m.amountLabel, shown: amount, value: copy.amount, copyLabel: m.copyAmount },
            { label: m.purposeLabel, shown: copy.purpose, value: copy.purpose, copyLabel: m.copyPurpose },
          ].map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-col py-2">
                <dt className="text-sub text-muted">{row.label}</dt>
                <dd className="text-body text-ink wrap-break-word">{row.shown}</dd>
              </div>
              <CopyButton value={row.value} label={row.copyLabel} />
            </div>
          ))}
        </dl>
        {offerHref && (
          // PDF — обработчик маршрута, а не экран: обычная ссылка в новой вкладке.
          <TextLink href={offerHref} external>
            {dealApp.openDocument.CONTRACT}
          </TextLink>
        )}
        <p className="text-body text-muted">{t.manual.protectedAfter}</p>
      </Stack>
    </Card>
  );
}

/**
 * Согласие для банка и оплата. Мастер согласие дал — форма оплаты: при переводе — что даст нажатие, текст согласия, отметка
 * (если своего ещё нет) и одно главное действие «Оплатить N ₸» или «Запросить, как перевести» в `ActionDock`:
 * одним нажатием сохраняет отметку и оплачивает. Перед кнопкой — что это вся цена и аванса мастеру нет. Пока отметки нет, кнопка отключена, причина — видимым текстом рядом.
 * Мастер не дал — своё согласие можно дать заранее: это главное действие этого состояния (как в v1: отметка и оплата —
 * раздельные действия модуля); своё дано — действий нет. После оплаты: страница банка — переход по адресу модуля; иначе
 * карточка сделки с тостом. Двойное нажатие — одна отправка, а повтор модуль сводит к той же операции.
 */
export function PayForm(props: PayFormProps) {
  if (props.masterReady) return <PayStep {...props} />;
  return props.consentGiven ? (
    <Section title={t.consent.section}>
      <ConsentGiven />
    </Section>
  ) : (
    <AheadStep {...props} />
  );
}

function PayStep({ dealId, dealHref, amount, manual, consentGiven, document: doc }: PayFormProps) {
  const router = useRouter();
  const reasonId = useId();
  const [agreedVersion, setAgreedVersion] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<"bank" | "deal" | null>(null);
  const form = useActionForm(async (input: Parameters<typeof payAction>[0]) => refreshOnConflict(await payAction(input), () => router.refresh()), {
    onSuccess: (data: PayOutcome) => {
      if (data.redirectUrl) {
        setLeaving("bank");
        window.location.assign(data.redirectUrl);
        return;
      }
      if (data.status === "FAILED") {
        toast.error(t.errors.failed);
        router.refresh();
        return;
      }
      setLeaving("deal");
      toast(paidToast(data, manual !== null, amount));
      router.push(dealHref);
    },
  });
  const ready = consentGiven || isAgreed(agreedVersion, doc.version);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (leaving || !ready) return event.preventDefault();
    form.onSubmit(event);
  };

  return (
    <>
      {manual && <ManualHint amount={amount} offerHref={manual.offerHref} copy={manual.copy} />}
      <Section title={t.consent.section}>
        {consentGiven ? (
          <ConsentGiven />
        ) : (
          <>
            <p className="text-body text-muted">{t.consent.lead}</p>
            <ConsentText document={doc} />
          </>
        )}
        <form key={doc.version} id={PAY_FORM} method="post" onSubmit={onSubmit} noValidate>
          <Stack>
            <HiddenField name="dealId" value={dealId} />
            {!consentGiven && (
              <>
                <HiddenField name="version" value={doc.version} />
                <Checkbox
                  name="agreed"
                  value="on"
                  label={t.consent.agree}
                  checked={isAgreed(agreedVersion, doc.version)}
                  onChange={(e) => setAgreedVersion(e.currentTarget.checked ? doc.version : null)}
                  error={form.fieldErrors.agreed}
                />
              </>
            )}
            <p className="text-body text-ink">{t.fullPayment}</p>
            {!ready && (
              <p id={reasonId} className="text-body text-ink">
                {t.disabledReason}
              </p>
            )}
            <FormError error={form.error} atField={Boolean(form.fieldErrors.agreed)} />
            {leaving === "bank" && (
              <p role="status" className="text-body text-muted">
                {t.redirecting}
              </p>
            )}
          </Stack>
        </form>
      </Section>
      <ActionDock>
        <Button type="submit" form={PAY_FORM} pending={form.pending || leaving !== null} disabled={!ready} aria-describedby={ready ? undefined : reasonId}>
          {payLabel(amount, manual !== null)}
        </Button>
      </ActionDock>
    </>
  );
}

function AheadStep({ dealId, document: doc }: PayFormProps) {
  const router = useRouter();
  const form = useActionForm(async (input: Parameters<typeof giveBankConsentAction>[0]) => refreshOnConflict(await giveBankConsentAction(input), () => router.refresh()), {
    onSuccess: () => {
      toast(t.consent.saved);
      router.refresh();
    },
  });
  return (
    <>
      <Section title={t.consent.section}>
        <p className="text-body text-muted">{t.consent.lead}</p>
        <ConsentText document={doc} />
        <form key={doc.version} id={CONSENT_FORM} method="post" onSubmit={form.onSubmit} noValidate>
          <Stack>
            <HiddenField name="dealId" value={dealId} />
            <HiddenField name="version" value={doc.version} />
            <Checkbox name="agreed" value="on" label={t.consent.agree} error={form.fieldErrors.agreed} />
            <FormError error={form.error} atField={Boolean(form.fieldErrors.agreed)} />
          </Stack>
        </form>
      </Section>
      <ActionDock>
        <Button type="submit" form={CONSENT_FORM} pending={form.pending}>
          {t.consent.giveAhead}
        </Button>
      </ActionDock>
    </>
  );
}
