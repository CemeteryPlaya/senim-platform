"use client";

import { useState } from "react";
import { operator } from "@/i18n/ru/app/operator";
import { Button } from "@/kit";
import { FormError } from "../../_shell/FormError";
import { useActionForm } from "../../_shell/form";
import { checkIdentityAction } from "./identity-check-actions";
import { identityRows, type IdentityRow } from "./identity-rows";

const t = operator.identityCheck;

/**
 * Полный ИИН человека для сверки с удостоверением (ADR-021): последние 4 цифры и тихая кнопка «Показать ИИН полностью».
 * Номер приходит ответом на нажатие и живёт только в памяти этой карточки: ни в разметке страницы, ни в адресе его нет;
 * «Скрыть ИИН» его забывает. Кнопка одна и та же — фокус при показе не теряется.
 *
 * `submission` — подача, которую решает оператор: мастер отправил данные заново и страница обновилась сама — открытый
 * номер исчезает, иначе новую подачу сверили бы со старым ИИН.
 */
export function IdentityReveal({ submission, ...props }: Props & { submission?: string | null }) {
  return <Reveal key={submission} {...props} />;
}

type Props = { userId: string; last4?: string };

function Reveal({ userId, last4 }: Props) {
  const [rows, setRows] = useState<IdentityRow[] | null>(null);
  const form = useActionForm(checkIdentityAction, { toInput: () => ({ userId }), onSuccess: (identity) => setRows(identityRows(identity)) });
  return (
    <div className="flex flex-col items-start gap-1">
      {last4 && !rows && <span className="tabular-nums">{t.masked(last4)}</span>}
      {rows && (
        <>
          <dl className="m-0 flex flex-col gap-2">
            {rows.map((row) => (
              <div key={row.label}>
                <dt className="text-sub text-muted">{row.label}</dt>
                <dd className={row.numeric ? "m-0 text-body text-ink tabular-nums" : "m-0 text-body text-ink wrap-break-word"}>{row.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sub text-muted">{t.logged}</p>
        </>
      )}
      <FormError error={form.error} />
      <Button variant="quiet" flush pending={form.pending} aria-expanded={rows !== null} onClick={() => (rows ? setRows(null) : void form.submit(new FormData()))}>
        {rows ? t.hide : t.show}
      </Button>
    </div>
  );
}
