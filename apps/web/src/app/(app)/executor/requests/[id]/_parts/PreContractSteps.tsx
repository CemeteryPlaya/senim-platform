"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type RefObject } from "react";
import type { z } from "zod";
import { masterPreContract } from "@/i18n/ru/app/master-pre-contract";
import { common } from "@/i18n/ru/common";
import {
  ActionDock,
  Button,
  Card,
  Columns,
  ConfirmDialog,
  DateField,
  formatMoney,
  handleActionError,
  Money,
  MoneyField,
  Section,
  Select,
  Stack,
  TextArea,
  TextField,
  toast,
  toastActionError,
} from "@/kit";
import { kztToTiyn } from "@/modules/payments/client";
import { completeMeasurementSchema, scheduleMeasurementSchema, submitProjectSchema, sumLines } from "@/modules/requests/client";
import type { ActionResult } from "@/platform/action";
import { todayAstana } from "@/platform/astana";
import type { Device } from "@/platform/device";
import { useActionForm } from "../../../../_shell/form";
import { LinkButton } from "../../../../_shell/LinkButton";
import { useSettle } from "../../../../_shell/settle";
import { firstErrors } from "../../../../measurer/_parts/visit-input";
import { completeMeasurementAction, confirmDepositAction, measurementNoDealAction, scheduleMeasurementAction, submitProjectAction } from "../actions";
import type { ProjectDraft } from "./pre-view";

// Действия доофертных шагов мастера (сценарии до оферты, флаг preContractFlows) — перенос форм v1 (`ExecutorForms`,
// `PreContractExecutor`, `ProjectForm`) на kit. Ввод проверяет схема модуля сразу (ошибки — у полей), отправляет действие
// v2 с той же функцией модуля; успех — тост и обновлённый экран (следующий шаг), отказ — тост и обновлённый экран.
// Двойное нажатие гасит кнопка в ожидании, повтор после успеха — отказ модуля без второго эффекта.

const t = masterPreContract;
const CANCEL = common.actions.cancel;

/**
 * Форма шага: проверка схемой модуля в браузере (ошибки у полей через `reject`), затем действие; пока оно идёт — кнопка в
 * ожидании и повтор не уходит. Сбой связи — тост (`handleActionError`; устаревшая вкладка — перезагрузка или тост с
 * кнопкой «Обновить»).
 */
function useStepForm<S extends z.ZodType, T>(
  schema: S,
  action: (input: z.input<S>) => Promise<ActionResult<T>>,
  done: string,
  formRef: RefObject<HTMLFormElement | null>,
) {
  const router = useRouter();
  const settle = useSettle();
  const form = useActionForm(action, { formRef });
  const [pending, setPending] = useState(false);
  async function submit(raw: z.input<S>) {
    if (pending) return;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      form.reject(firstErrors(parsed.error));
      return;
    }
    setPending(true);
    try {
      settle(await action(raw), () => {
        toast(done);
        router.refresh();
      });
    } catch (e) {
      const view = handleActionError(e);
      if (view) toastActionError(view);
    } finally {
      setPending(false);
    }
  }
  return { errors: form.fieldErrors, pending, submit, reject: form.reject };
}

/** «Залог получен»: главное действие шага, с подтверждением (как в v1). */
export function DepositConfirm({ device, offerId }: { device: Device; offerId: string }) {
  const router = useRouter();
  const settle = useSettle();
  return (
    <ActionDock>
      <ConfirmDialog
        device={device}
        trigger={<Button>{t.deposit.confirm}</Button>}
        title={t.deposit.dialog.title}
        description={t.deposit.dialog.body}
        confirmLabel={t.deposit.dialog.action}
        cancelLabel={CANCEL}
        onConfirm={async () =>
          settle(await confirmDepositAction({ offerId }), () => {
            toast(t.deposit.done);
            router.refresh();
          })
        }
      />
    </ActionDock>
  );
}

const SCHEDULE_FORM = "pre-schedule";

/** Начало замера: с 08:00 до 20:00 по полчаса. */
const TIMES = Array.from({ length: 25 }, (_, i) => {
  const time = `${String(8 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
  return { value: time, label: time };
});

/**
 * Дата и время одним значением: наружу — `YYYY-MM-DDTHH:mm` или `""`, пока не выбраны обе части. Каждая часть живёт в своём
 * поле; `name` у них общий — правка любой снимает ошибку, а сама ошибка стоит у даты.
 */
function DateTimeParts({ name, onChange, error }: { name: string; onChange: (value: string) => void; error: string | undefined }) {
  const parts = useRef({ date: "", time: "" });
  const [today] = useState(() => todayAstana());
  const set = (patch: Partial<typeof parts.current>) => {
    parts.current = { ...parts.current, ...patch };
    const { date, time } = parts.current;
    onChange(date && time ? `${date}T${time}` : "");
  };
  return (
    <Columns count={2}>
      <DateField label={t.schedule.date} name={name} required min={today} onChange={(date) => set({ date })} error={error} />
      <Select label={t.schedule.time} name={name} required placeholder={t.schedule.timePlaceholder} options={TIMES} onChange={(time) => set({ time })} />
    </Columns>
  );
}

/** Назначить замер: дата и время — по Астане, где бы ни было устройство; на сервер — ISO-строка (как в v1). */
export function ScheduleForm({ offerId }: { offerId: string }) {
  const [when, setWhen] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const f = useStepForm(scheduleMeasurementSchema, scheduleMeasurementAction, t.schedule.done, formRef);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!when) {
      f.reject({ scheduledAt: t.schedule.required });
      return;
    }
    void f.submit({ offerId, scheduledAt: new Date(`${when}:00+05:00`).toISOString() });
  };
  return (
    <>
      <Section title={t.schedule.title}>
        <Card>
          <form id={SCHEDULE_FORM} ref={formRef} onSubmit={onSubmit} noValidate>
            <DateTimeParts name="scheduledAt" onChange={setWhen} error={f.errors.scheduledAt} />
          </form>
        </Card>
      </Section>
      <ActionDock>
        <Button type="submit" form={SCHEDULE_FORM} pending={f.pending}>
          {t.schedule.submit}
        </Button>
      </ActionDock>
    </>
  );
}

const COMPLETE_FORM = "pre-complete";
const RESULT_MAX = 1000;

/** Итог замера: итоговая цена (целые тенге) и итог для покупателя. */
export function CompleteForm({ measurementId }: { measurementId: string }) {
  const [price, setPrice] = useState<number | null>(null);
  const [result, setResult] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const f = useStepForm(completeMeasurementSchema, completeMeasurementAction, t.complete.done, formRef);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void f.submit({ measurementId, finalPrice: price ?? Number.NaN, result });
  };
  return (
    <>
      <Section title={t.complete.title}>
        <Card>
          <form id={COMPLETE_FORM} ref={formRef} onSubmit={onSubmit} noValidate>
            <Stack>
              <MoneyField label={t.complete.finalPrice} name="finalPrice" onValueChange={(tiyn) => setPrice(tiyn === null ? null : Number(tiyn / 100n))} error={f.errors.finalPrice} />
              <TextArea label={t.complete.result} name="result" value={result} maxLength={RESULT_MAX} onChange={(e) => setResult(e.target.value)} error={f.errors.result} />
            </Stack>
          </form>
        </Card>
      </Section>
      <ActionDock>
        <Button type="submit" form={COMPLETE_FORM} pending={f.pending}>
          {t.complete.submit}
        </Button>
      </ActionDock>
    </>
  );
}

/** «Сделка не состоялась» — вторичное действие с подтверждением (необратимо: заявка снова открыта другим мастерам). */
export function NoDealButton({ device, measurementId }: { device: Device; measurementId: string }) {
  const router = useRouter();
  const settle = useSettle();
  return (
    <div className="flex">
      <ConfirmDialog
        device={device}
        tone="danger"
        trigger={<LinkButton label={t.noDeal.action} />}
        title={t.noDeal.dialog.title}
        description={t.noDeal.dialog.body}
        confirmLabel={t.noDeal.dialog.action}
        cancelLabel={CANCEL}
        onConfirm={async () =>
          settle(await measurementNoDealAction({ measurementId, result: "" }), () => {
            toast(t.noDeal.done);
            router.refresh();
          })
        }
      />
    </div>
  );
}

type Line = { title: string; amount: number | null };
const PROJECT_FORM = "pre-project";
const MATERIALS_MAX = 2000;
const p = t.project;

/** Число из поля «срок» и «гарантия»: пусто или не число — NaN, схема модуля ответит у поля. */
const whole = (raw: string): number => (raw.trim() === "" ? Number.NaN : Number(raw.replace(/\s/g, "")));

/**
 * Проект: материалы, строки расшифровки (название, сумма), срок, гарантия; итоговая цена — сумма строк (как в v1). Новая
 * версия после «Внести изменения» начинается с прошлой.
 */
export function ProjectForm({
  offerId,
  initial,
  isNewVersion,
  tolerance,
}: {
  offerId: string;
  initial: ProjectDraft;
  isNewVersion: boolean;
  /** Допуск «оферты до замера» (целые тенге); итог вне него — ошибка у итога сразу, как ответил бы модуль. */
  tolerance: { min: number; max: number } | null;
}) {
  const [materials, setMaterials] = useState(initial.materials);
  // Ключ строки — для React: строки добавляются и убираются, индекс сдвинулся бы.
  const seq = useRef(initial.costLines.length);
  const [lines, setLines] = useState<(Line & { key: number })[]>(initial.costLines.map((l, i) => ({ title: l.title, amount: l.amount, key: i })));
  const [days, setDays] = useState(String(initial.durationDays));
  const [warranty, setWarranty] = useState(String(initial.warrantyMonths));
  const formRef = useRef<HTMLFormElement>(null);
  const f = useStepForm(submitProjectSchema, submitProjectAction, p.sent, formRef);
  const total = sumLines(lines.map((l) => ({ amount: l.amount ?? 0 })));
  const setLine = (key: number, patch: Partial<Line>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const costLines = lines.map((l) => ({ title: l.title, amount: l.amount ?? Number.NaN }));
    if (tolerance && (total < tolerance.min || total > tolerance.max)) {
      f.reject({ totalPrice: t.errors.outOfTolerance(formatMoney(kztToTiyn(tolerance.min)), formatMoney(kztToTiyn(tolerance.max))) });
      return;
    }
    void f.submit({ offerId, materials, costLines, durationDays: whole(days), warrantyMonths: whole(warranty), totalPrice: total });
  };
  return (
    <>
      <Section title={p.title}>
        <Card>
          <form id={PROJECT_FORM} ref={formRef} onSubmit={onSubmit} noValidate>
            <Stack gap="section">
              <TextArea label={p.materials} name="materials" value={materials} maxLength={MATERIALS_MAX} onChange={(e) => setMaterials(e.target.value)} error={f.errors.materials} />
              <fieldset className="flex flex-col gap-stack-group">
                <legend className="mb-2 text-headline text-ink">{p.costLines}</legend>
                {f.errors.costLines && (
                  <p role="alert" className="text-sub text-danger">
                    {f.errors.costLines}
                  </p>
                )}
                {lines.map((line, i) => (
                  <Stack key={line.key} gap="tight">
                    <TextField label={p.lineTitle(i + 1)} name={`costLines.${i}.title`} value={line.title} onChange={(e) => setLine(line.key, { title: e.target.value })} error={f.errors[`costLines.${i}.title`]} />
                    <MoneyField
                      label={p.lineAmount(i + 1)}
                      name={`costLines.${i}.amount`}
                      defaultTiyn={line.amount === null ? null : BigInt(line.amount) * 100n}
                      onValueChange={(tiyn) => setLine(line.key, { amount: tiyn === null ? null : Number(tiyn / 100n) })}
                      error={f.errors[`costLines.${i}.amount`]}
                    />
                    {lines.length > 1 && (
                      <div className="flex">
                        <Button variant="quiet" flush onClick={() => setLines(lines.filter((l) => l.key !== line.key))}>
                          {p.removeLine(i + 1)}
                        </Button>
                      </div>
                    )}
                  </Stack>
                ))}
                <div className="flex">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      seq.current += 1;
                      setLines([...lines, { title: "", amount: null, key: seq.current }]);
                    }}
                  >
                    {p.addLine}
                  </Button>
                </div>
              </fieldset>
              <TextField label={p.duration} name="durationDays" inputMode="numeric" autoComplete="off" value={days} onChange={(e) => setDays(e.target.value)} error={f.errors.durationDays} />
              <TextField label={p.warranty} name="warrantyMonths" inputMode="numeric" autoComplete="off" value={warranty} onChange={(e) => setWarranty(e.target.value)} error={f.errors.warrantyMonths} />
              <div className="flex flex-col gap-1" aria-live="polite">
                <p className="text-sub text-muted">
                  {p.total} · {p.totalHint}
                </p>
                <p className="text-amount text-ink">
                  <Money tiyn={BigInt(total) * 100n} />
                </p>
                {f.errors.totalPrice && (
                  <p role="alert" className="text-sub text-danger">
                    {f.errors.totalPrice}
                  </p>
                )}
              </div>
            </Stack>
          </form>
        </Card>
      </Section>
      <ActionDock>
        <Button type="submit" form={PROJECT_FORM} pending={f.pending}>
          {isNewVersion ? p.sendNew : p.send}
        </Button>
      </ActionDock>
    </>
  );
}
