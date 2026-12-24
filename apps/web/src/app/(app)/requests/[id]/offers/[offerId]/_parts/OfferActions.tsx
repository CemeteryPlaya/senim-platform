"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type RefObject } from "react";
import { buyerPreContract } from "@/i18n/ru/app/buyer-pre-contract";
import { offer } from "@/i18n/ru/app/offer";
import { Button, ConfirmDialog, Dialog, HiddenField, formatMoney, Money, MoneyField, Notice, Sheet, Stack, toast } from "@/kit";
import { computeDealMoney, MAX_PRICE_TIYN } from "@/modules/payments/client";
import type { Device } from "@/platform/device";
import { hasBuyerIdentity, type BuyerIdentity } from "../../../../../_parts/buyer-identity";
import { focusFirstField, IdentityFields, identityErrorAtField, useIdentityFields } from "../../../../../_parts/IdentityFields";
import { FormError } from "../../../../../_shell/FormError";
import { useActionForm } from "../../../../../_shell/form";
import { LinkButton } from "../../../../../_shell/LinkButton";
import { useSettle } from "../../../../../_shell/settle";
import { to } from "../../../../../_shell/paths";
import { acceptPriceAction, chooseOfferAction, proposePriceAction, withdrawPriceAction } from "../actions";
import type { MasterPrice } from "./offer-view";

const t = offer;

export type AcceptButtonProps = {
  device: Device;
  offerId: string;
  /** Предложение цены, которое человек видит на экране: принимается ровно оно. */
  proposalId: string;
  label: string;
  confirmTitle: string;
  confirmDescription: string;
  /** ФИО и ИИН покупателя по проекции: без них «Принять цену» — окно с полями, а не подтверждение. */
  identity: BuyerIdentity;
};

const dealHref = (dealId: string) => to(`/deals/${encodeURIComponent(dealId)}`);

/**
 * «Принять X» — главное действие экрана: подтверждение (шторка на телефоне, диалог на компьютере) с ценой, защитой
 * сделки и суммой к оплате; после — сделка. Двойное нажатие гасит окно (кнопка в ожидании), повтор запроса — действие
 * (та же сделка). Мастер успел изменить цену — тост и обновлённый экран, сделки нет. У покупателя без ФИО и ИИН вместо
 * подтверждения — окно с формой (`AcceptWithIdentity`): без них сделка не создаётся. Подтверждение получило отказ
 * IDENTITY_REQUIRED (данные пропали, пока экран был открыт) — тост и обновлённый экран, он нарисует форму.
 */
export function AcceptButton(props: AcceptButtonProps) {
  return hasBuyerIdentity(props.identity) ? <AcceptConfirm {...props} /> : <AcceptWithIdentity {...props} />;
}

function AcceptConfirm({ device, offerId, proposalId, label, confirmTitle, confirmDescription }: AcceptButtonProps) {
  const router = useRouter();
  const settle = useSettle();
  return (
    <ConfirmDialog
      device={device}
      trigger={<Button>{label}</Button>}
      title={confirmTitle}
      description={confirmDescription}
      confirmLabel={t.acceptConfirm.confirm}
      onConfirm={async () => settle(await acceptPriceAction({ offerId, proposalId }), ({ dealId }) => router.push(dealHref(dealId)))}
    />
  );
}

/**
 * Принять цену с ФИО и ИИН внутри окна: монтируется при каждом открытии — прошлые ошибки не остаются. Ошибки — у полей
 * (формат, «ИИН уже указан» со ссылкой в поддержку, лимит попыток); прочие — общей строкой. Успех — экран сделки.
 */
export function AcceptForm({
  device,
  offerId,
  proposalId,
  identity,
  formRef,
}: Pick<AcceptButtonProps, "device" | "offerId" | "proposalId" | "identity"> & { formRef?: RefObject<HTMLFormElement | null> }) {
  const router = useRouter();
  const form = useActionForm(acceptPriceAction, { onSuccess: ({ dealId }) => router.push(dealHref(dealId)) });
  const shown = useIdentityFields(identity, form.fieldErrors);
  return (
    <form method="post" ref={formRef} onSubmit={form.onSubmit} noValidate>
      <Stack>
        <HiddenField name="offerId" value={offerId} />
        <HiddenField name="proposalId" value={proposalId} />
        <IdentityFields identity={identity} shown={shown} errors={form.fieldErrors} />
        <FormError error={form.error} atField={identityErrorAtField(form.fieldErrors)} />
        <Button type="submit" full={device === "mobile"} pending={form.pending}>
          {t.acceptConfirm.confirm}
        </Button>
      </Stack>
    </form>
  );
}

function AcceptWithIdentity({ device, offerId, proposalId, label, confirmTitle, confirmDescription, identity }: AcceptButtonProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const Window = device === "mobile" ? Sheet : Dialog;
  return (
    <Window
      title={confirmTitle}
      description={confirmDescription}
      trigger={<Button>{label}</Button>}
      onOpenAutoFocus={(event) => {
        if (focusFirstField(formRef.current)) event.preventDefault();
      }}
    >
      <AcceptForm device={device} offerId={offerId} proposalId={proposalId} identity={identity} formRef={formRef} />
    </Window>
  );
}

/** Похоже на опечатку (лишний ноль, пропущенные «000»). Сумма выше открытой цены мастера — не здесь: её не пропустит сервер. */
function priceWarning(tiyn: bigint | null, master: MasterPrice | null): string | null {
  if (tiyn === null || !master) return null;
  if (!master.open && tiyn > master.tiyn) return t.propose.warnings.above(formatMoney(master.tiyn));
  return tiyn * 2n < master.tiyn ? t.propose.warnings.low(formatMoney(master.tiyn)) : null;
}

/**
 * Форма своей цены внутри окна: монтируется при каждом открытии — прошлые ошибки не остаются. Открытой цены мастера нет —
 * в поле его последняя цена: чаще всего хотят вернуться к ней. У покупателя без ФИО и ИИН
 * под суммой — их поля (мастер может принять цену — и сделка создастся); ответ с ошибкой у ФИО или ИИН раскрывает поля и
 * в форме без них. Ошибка у суммы или у ФИО/ИИН — без общей плашки.
 */
export function ProposeForm({
  device,
  offerId,
  masterPrice,
  identity,
  onDone,
  formRef,
}: {
  device: Device;
  offerId: string;
  masterPrice: MasterPrice | null;
  identity: BuyerIdentity;
  onDone: () => void;
  formRef?: RefObject<HTMLFormElement | null>;
}) {
  const form = useActionForm(proposePriceAction, { onSuccess: onDone });
  const shown = useIdentityFields(identity, form.fieldErrors);
  const initial = masterPrice && !masterPrice.open ? masterPrice.tiyn : null;
  const [tiyn, setTiyn] = useState<bigint | null>(initial);
  const warning = priceWarning(tiyn, masterPrice);
  // Сколько заплатит покупатель по введённой цене: цена без доплат (ADR-015) — тот же расчёт, что у сделки.
  const total = tiyn !== null && tiyn > 0n && tiyn <= MAX_PRICE_TIYN ? computeDealMoney(tiyn).buyerTotalTiyn : null;
  return (
    <form method="post" ref={formRef} onSubmit={form.onSubmit} noValidate>
      <Stack>
        <HiddenField name="offerId" value={offerId} />
        <MoneyField
          label={t.propose.amount}
          name="amount"
          enterKeyHint={shown.any ? "next" : "send"}
          defaultTiyn={initial}
          onValueChange={setTiyn}
          error={form.fieldErrors.amount}
          under={
            total !== null && (
              <div className="flex flex-col gap-2" aria-live="polite">
                <p className="flex items-baseline justify-between gap-4 text-body text-ink">
                  <span>{t.propose.toPay}</span>
                  <Money tiyn={total} />
                </p>
                {warning && <Notice tone="warn">{warning}</Notice>}
              </div>
            )
          }
        />
        {shown.any && <IdentityFields identity={identity} shown={shown} errors={form.fieldErrors} />}
        <FormError error={form.error} atField={form.fieldErrors.amount !== undefined || identityErrorAtField(form.fieldErrors)} />
        <Button type="submit" full={device === "mobile"} pending={form.pending}>
          {t.propose.submit}
        </Button>
      </Stack>
    </form>
  );
}

/**
 * «Предложить свою цену»: поле суммы в тенге в шторке (телефон) или диалоге (компьютер); в описании окна — что будет с ценой мастера.
 * Пока окно закрыто, на экране только открыватель: главная кнопка (`primary` — когда это единственное действие торга)
 * или тихая кнопка-ссылка под «Сейчас». Ошибки — у поля; после отправки окно закрывается и экран обновляется (торг —
 * «ждём ответа мастера»); закрытие окна тоже обновляет экран. У покупателя без ФИО и ИИН — их поля под суммой, фокус
 * при открытии — на первом поле.
 */
export function ProposeButton({
  device,
  offerId,
  primary,
  description,
  masterPrice,
  identity,
}: {
  device: Device;
  offerId: string;
  primary: boolean;
  description: string;
  masterPrice: MasterPrice | null;
  identity: BuyerIdentity;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const change = (next: boolean) => {
    setOpen(next);
    if (!next) router.refresh();
  };
  const Window = device === "mobile" ? Sheet : Dialog;
  return (
    <Window
      title={t.propose.title}
      description={description}
      trigger={primary ? <Button>{t.actions.propose}</Button> : <LinkButton label={t.actions.propose} />}
      open={open}
      onOpenChange={change}
      {...(!hasBuyerIdentity(identity) && {
        onOpenAutoFocus: (event: Event) => {
          if (focusFirstField(formRef.current)) event.preventDefault();
        },
      })}
    >
      <ProposeForm
        device={device}
        offerId={offerId}
        masterPrice={masterPrice}
        identity={identity}
        formRef={formRef}
        onDone={() => {
          toast(t.toasts.proposed);
          change(false);
        }}
      />
    </Window>
  );
}

/** «Отозвать мою цену»: своё открытое, с подтверждением; после — экран обновляется (цены, ждущей ответа, нет). */
export function WithdrawButton({ device, proposalId }: { device: Device; proposalId: string }) {
  const router = useRouter();
  const settle = useSettle();
  return (
    <ConfirmDialog
      device={device}
      trigger={<LinkButton label={t.actions.withdraw} />}
      title={t.withdrawConfirm.title}
      description={t.withdrawConfirm.description}
      confirmLabel={t.withdrawConfirm.confirm}
      onConfirm={async () =>
        settle(await withdrawPriceAction({ proposalId }), () => {
          toast(t.toasts.withdrawn);
          router.refresh();
        })
      }
    />
  );
}

/**
 * «Выбрать и перейти к замеру» (сценарий до оферты, флаг preContractFlows) — главное действие: подтверждение (шторка на
 * телефоне, диалог на компьютере), затем карточка заявки со следующим шагом. Двойное нажатие гасит окно, повтор запроса —
 * тот же ответ. Заявку успели изменить — тост и обновлённый экран.
 */
export function ChooseButton({ device, requestId, offerId, label, confirmTitle, confirmDescription }: Omit<AcceptButtonProps, "proposalId" | "identity"> & { requestId: string }) {
  const router = useRouter();
  const settle = useSettle();
  return (
    <ConfirmDialog
      device={device}
      trigger={<Button>{label}</Button>}
      title={confirmTitle}
      description={confirmDescription}
      confirmLabel={buyerPreContract.offer.choose.dialog.action}
      onConfirm={async () =>
        settle(await chooseOfferAction({ requestId, offerId }), () => {
          toast(buyerPreContract.offer.choose.done);
          router.push(to(`/requests/${encodeURIComponent(requestId)}`));
        })
      }
    />
  );
}
