"use client";

import { useState } from "react";
import { common } from "@/i18n/ru/common";
import { requests } from "@/i18n/ru/requests";
import { Button, HiddenField, Notice, Select, Stack, TextField, toast } from "@/kit";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { allowOfferRetryAction, assignSiteMeasurerAction } from "../actions";

const t = requests.pre.operator;
const REASON_MAX = 300;

/**
 * Назначить замерщика (как в v1): выбор из замерщиков и «Назначить». Кнопка второстепенная — форм столько, сколько заявок,
 * главной кнопки на экране нет. После — тост; экран перерисовывает действие (у заявки — «Назначен: …»).
 */
export function AssignMeasurerForm({ requestId, measurers, label }: { requestId: string; measurers: readonly { id: string; name: string }[]; label: string }) {
  const [measurerId, setMeasurerId] = useState(measurers[0]?.id ?? "");
  const form = useActionForm(assignSiteMeasurerAction, { onSuccess: () => toast(t.assigned(measurers.find((m) => m.id === measurerId)?.name ?? "")) });
  return (
    <form onSubmit={form.onSubmit} noValidate>
      <Stack gap="tight">
        <HiddenField name="requestId" value={requestId} />
        <Select label={t.measurer} name="measurerId" value={measurerId} onChange={(e) => setMeasurerId(e.target.value)} error={form.fieldErrors.measurerId}>
          {measurers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
        <FormError error={form.error} />
        <div className="flex">
          <Button type="submit" variant="secondary" size="sm" pending={form.pending} aria-label={common.ui.actionFor(t.assign, label)}>
            {t.assign}
          </Button>
        </div>
      </Stack>
    </form>
  );
}

/** Разрешить повторное предложение (№16, как в v1): причина обязательна, попадает в журнал. После — плашка «Разрешено». */
export function AllowRetryForm({ requestId, executorId, label }: { requestId: string; executorId: string; label: string }) {
  const [done, setDone] = useState(false);
  const form = useActionForm(allowOfferRetryAction, { onSuccess: () => setDone(true) });
  if (done) {
    return (
      <Notice tone="info" live>
        {t.retryDone}
      </Notice>
    );
  }
  return (
    <form onSubmit={form.onSubmit} noValidate>
      <Stack gap="tight">
        <HiddenField name="requestId" value={requestId} />
        <HiddenField name="executorId" value={executorId} />
        <TextField label={t.retryReason} name="reason" maxLength={REASON_MAX} autoComplete="off" error={form.fieldErrors.reason} />
        <FormError error={form.error} atField={Boolean(form.fieldErrors.reason)} />
        <div className="flex">
          <Button type="submit" variant="secondary" size="sm" pending={form.pending} aria-label={common.ui.actionFor(t.retry, label)}>
            {t.retry}
          </Button>
        </div>
      </Stack>
    </form>
  );
}
