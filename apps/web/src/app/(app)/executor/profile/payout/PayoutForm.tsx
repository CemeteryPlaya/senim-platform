"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { masterCompany } from "@/i18n/ru/app/master-company";
import { ActionDock, Button, Card, Explain, IbanField, Stack, toast } from "@/kit";
import type { Device } from "@/platform/device";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { savePayoutAction } from "./actions";
import { ibanProblem } from "./payout-view";

const t = masterCompany.payout.form;
const FORM = "payout-form";

/**
 * Ввод IBAN. Номер проверяется в браузере теми же правилами, что на сервере (формат и контрольная сумма), и только потом
 * уходит. Поле пустое и после сохранения: полный номер не возвращается в браузер, экран обновляется и показывает последние
 * 4 знака. Счёт уже указан (`hasAccount`) — подпись поля и кнопка говорят о смене: иначе пустое поле читается как «счёт не
 * сохранился». «Сохранить счёт» или «Сменить счёт» — главное действие экрана (док на телефоне).
 */
export function PayoutForm({ device, hasAccount }: { device: Device; hasAccount: boolean }) {
  const router = useRouter();
  // Номер держит поле IbanField (в форму уходит 20 знаков без пробелов); после сохранения поле пересоздаётся пустым.
  const [round, setRound] = useState(0);
  const root = useRef<HTMLFormElement>(null);
  const form = useActionForm(savePayoutAction, {
    formRef: root,
    toInput: (fd) => ({ iban: String(fd.get("iban") ?? "") }),
    onSuccess: () => {
      setRound((n) => n + 1);
      toast(t.saved);
      router.refresh();
    },
  });
  const error = form.fieldErrors.iban;

  // Проверка в браузере — те же правила, что на сервере; отказ показывается как ошибка у поля (фокус и снятие при правке — у хука).
  function submit(event: FormEvent<HTMLFormElement>) {
    const problem = ibanProblem(String(new FormData(event.currentTarget).get("iban") ?? ""));
    if (problem === null) return form.onSubmit(event);
    event.preventDefault();
    form.reject({ iban: problem });
  }

  return (
    <>
      <Card>
        <form id={FORM} ref={root} method="post" onSubmit={submit} noValidate>
          <Stack>
            <IbanField key={round} label={hasAccount ? t.ibanNew : t.iban} name="iban" error={error} />
            <div>
              <Explain label={t.explain.label} title={t.explain.title} device={device}>
                {t.explain.points.map((point) => (
                  <p key={point} className="mb-2 last:mb-0">
                    {point}
                  </p>
                ))}
              </Explain>
            </div>
            <FormError error={form.error} atField={Boolean(error)} />
          </Stack>
        </form>
      </Card>
      <ActionDock>
        <Button type="submit" form={FORM} pending={form.pending}>
          {hasAccount ? t.change : t.save}
        </Button>
      </ActionDock>
    </>
  );
}
