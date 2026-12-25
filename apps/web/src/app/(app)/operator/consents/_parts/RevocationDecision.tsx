"use client";

import { useRef, useState } from "react";
import { operatorQueues } from "@/i18n/ru/app/operator-queues";
import { Button, ConfirmDialog, HiddenField } from "@/kit";
import type { Device } from "@/platform/device";
import { FormError } from "../../../_shell/FormError";
import { useDecisionDone } from "../../_parts/decision";
import { useOperatorForm } from "../../_parts/form";
import { ReasonWindow } from "../../_parts/ReasonWindow";
import { resolveRevocationAction } from "../actions";

const t = operatorQueues.consents;

/**
 * Решение по заявке на отзыв: «Отзыв исполнен» (вторичная кнопка — карточки равноправны) и рядом, в одну строку, тихая
 * кнопка «Отказать» (окно спросит причину, её человек увидит в «Моих данных»). При крупном шрифте строка переносится.
 * «Отзыв исполнен» необратим — сначала окно: чьё согласие (имя, последние цифры ИИН), идут ли у человека сделки и что будет дальше.
 */
export function RevocationDecision({ device, revocationId, name, iinLast4, openDeals }: { device: Device; revocationId: string; name: string; iinLast4: string | null; openDeals: number }) {
  const anchor = useRef<HTMLDivElement>(null);
  const done = useDecisionDone(anchor);
  const formRef = useRef<HTMLFormElement>(null);
  const [confirming, setConfirming] = useState(false);
  const form = useOperatorForm(resolveRevocationAction, { formRef, onSuccess: () => done(t.completed) });
  return (
    <div ref={anchor} className="flex flex-col gap-stack-group">
      <FormError error={form.error} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <form
          ref={formRef}
          onSubmit={(event) => {
            event.preventDefault();
            setConfirming(true);
          }}
          noValidate
        >
          <HiddenField name="revocationId" value={revocationId} />
          <HiddenField name="decision" value="COMPLETED" />
          <Button type="submit" variant="secondary" pending={form.pending}>
            {t.complete}
          </Button>
        </form>
        <ConfirmDialog
          device={device}
          tone="danger"
          open={confirming}
          onOpenChange={setConfirming}
          title={t.confirm.title}
          description={t.confirm.body(iinLast4 ? `${name}, ${t.iin(iinLast4)}` : name, openDeals > 0 ? t.openDealsWarning(openDeals) : null)}
          confirmLabel={t.confirm.submit}
          cancelLabel={t.confirm.cancel}
          onConfirm={() => form.submit(new FormData(formRef.current ?? undefined))}
        />
        <ReasonWindow device={device} action={resolveRevocationAction} fields={{ revocationId, decision: "REFUSED" }} texts={t.refuse} onDone={done} />
      </div>
    </div>
  );
}
