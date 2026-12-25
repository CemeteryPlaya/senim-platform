"use client";

import { useRef, useState, type FormEvent } from "react";
import { operatorDeals } from "@/i18n/ru/app/operator-deals";
import { Button, Card, List, ListRow, Stack, TextField } from "@/kit";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { to } from "../../../_shell/paths";
import { searchDealsAction } from "../actions";

const t = operatorDeals.list;

type Found = Extract<Awaited<ReturnType<typeof searchDealsAction>>, { ok: true }>["data"];

/**
 * Поиск сделки по имени или телефону стороны: запрос уходит телом (Server Action), найденное — списком под полем. Адрес
 * страницы не меняется, поэтому имя и телефон не остаются ни в нём, ни в истории браузера.
 */
export function DealSearch({ nameNotSet }: { nameNotSet: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [found, setFound] = useState<Found | null>(null);
  const form = useActionForm(searchDealsAction, { formRef, onSuccess: setFound });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Прежний ответ — не к новому запросу: под ошибкой он читался бы как её итог.
    setFound(null);
    form.onSubmit(event);
  }
  return (
    <Stack gap="tight">
      <form ref={formRef} onSubmit={onSubmit} method="post" noValidate className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <TextField label={t.search.label} name="q" type="search" maxLength={100} autoComplete="off" error={form.fieldErrors.q} />
        </div>
        <Button type="submit" variant="secondary" pending={form.pending}>
          {t.find}
        </Button>
      </form>
      <FormError error={form.error} atField={Boolean(form.fieldErrors.q)} />
      <p role="status" className="text-sub text-muted">
        {found === null ? t.search.hint : found.length === 0 ? t.search.none : t.search.found(found.length)}
      </p>
      {found !== null && found.length > 0 && (
        <Card padded={false}>
          <List>
            {found.map((deal) => (
              <ListRow
                key={deal.id}
                href={to(`/operator/deals/${encodeURIComponent(deal.id)}`)}
                label={t.dealShort(deal.number, deal.title)}
                detail={t.parties(deal.clientName ?? nameNotSet, deal.executorName)}
                value={deal.awaitsBank ? operatorDeals.settledByDispute : operatorDeals.dealStatus[deal.status]}
              />
            ))}
          </List>
        </Card>
      )}
    </Stack>
  );
}
