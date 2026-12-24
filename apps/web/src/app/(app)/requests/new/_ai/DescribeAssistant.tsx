"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { Button, Card, Checkbox, handleActionError, isStaleText, Notice, Section, Stack, StaleNotice, TextArea } from "@/kit";
import { ASSIST_TEXT_MAX, type AssistResult, type RequestDraft } from "@/modules/ai/client";
import type { ActionResult } from "@/platform/action";
import { FormError } from "../../../_shell/FormError";
import { outcomeOf } from "../../../_shell/form";
import { wizardHref } from "../steps";
import { forgetRoomDescription, forgetStep } from "../wizard-memory";
import { applyAssistAction, assistAction } from "./actions";
import { assistSteps, pickFields, previewRows, type PreviewKey } from "./ai-view";

const t = requestsApp.wizard.ai.describe;

export type DescribeAssistantProps = {
  /** Черновик заявки (DRAFT), для которого работает помощник. */
  draftId: string;
  /** Справочник типов мебели: название вместо slug и id типа для шага модуля. */
  types: readonly { id: string; slug: string; name: string }[];
  /** Поля только что перенесены (метка в адресе): показать «перенесено» вместо формы. */
  applied: boolean;
};

type View = { kind: "form" } | { kind: "preview"; result: AssistResult } | { kind: "applied" };

const here = () => ({ pathname: window.location.pathname, search: window.location.search });

/**
 * «Опишите своими словами» (флаг `ai`, как `DescribeAssistant` + `AssistantApply` v1): текст → поля заявки на проверку →
 * перенос отмеченных полей шагами модуля requests. После переноса первый шаг открывается заново с новыми значениями
 * (новая метка `assisted` в адресе: память переписанных полей стирается, иначе она перекрыла бы перенесённое). Свои кнопки —
 * второстепенные: главное действие шага («Дальше») одно, в доке.
 */
export function DescribeAssistant({ draftId, types, applied }: DescribeAssistantProps) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [view, setView] = useState<View>(applied ? { kind: "applied" } : { kind: "form" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function run<T>(call: () => Promise<ActionResult<T>>, onOk: (data: T) => void) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const outcome = outcomeOf(await call(), here());
      if (outcome.kind === "leave") return window.location.assign(outcome.href);
      if (outcome.kind === "error") return setError(outcome.fieldErrors.text ?? outcome.error);
      onOk(outcome.data);
    } catch (e) {
      // Сбой связи — текст у поля; устаревшая вкладка — перезагрузка (`null`) или «Сайт обновился…» с кнопкой «Обновить».
      const view = handleActionError(e);
      if (view) setError(view.text);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const submit = () => void run(() => assistAction({ requestId: draftId, text }), (result) => setView({ kind: "preview", result }));

  const apply = (draft: RequestDraft) => {
    const steps = assistSteps(draft, types);
    void run(
      () => applyAssistAction({ requestId: draftId, steps }),
      () => {
        forgetStep(draftId, "start");
        // Пожелания помощник пишет в описание шага «Комната».
        if (steps.some((step) => step.screen === "materials")) forgetRoomDescription(draftId);
        router.replace(`${wizardHref({ draft: draftId, step: "start" })}&assisted=${Date.now().toString(36)}`);
      },
    );
  };

  return (
    <Section title={t.title}>
      <Card>
        {view.kind === "form" && (
          <Stack>
            <p className="text-body text-muted">{t.lead}</p>
            <TextArea label={t.label} name="assistText" rows={4} maxLength={ASSIST_TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} {...(error && !isStaleText(error) ? { error } : {})} />
            {isStaleText(error) && <StaleNotice />}
            <div>
              <Button variant="secondary" pending={pending} onClick={submit}>
                {t.submit}
              </Button>
            </div>
          </Stack>
        )}
        {view.kind === "preview" && (
          <Preview result={view.result} types={types} pending={pending} error={error} onApply={apply} onRetry={() => setView({ kind: "form" })} />
        )}
        {view.kind === "applied" && (
          <Stack>
            <Notice tone="info" live>
              {t.applied}
            </Notice>
            <div>
              <Button variant="quiet" flush onClick={() => setView({ kind: "form" })}>
                {t.again}
              </Button>
            </div>
          </Stack>
        )}
      </Card>
    </Section>
  );
}

function Preview({
  result,
  types,
  pending,
  error,
  onApply,
  onRetry,
}: {
  result: AssistResult;
  types: DescribeAssistantProps["types"];
  pending: boolean;
  error: string | null;
  onApply: (draft: RequestDraft) => void;
  onRetry: () => void;
}) {
  const names = useMemo(() => Object.fromEntries(types.map((f) => [f.slug, f.name])), [types]);
  const rows = useMemo(() => previewRows(result.draft, names), [result.draft, names]);
  const [checked, setChecked] = useState<ReadonlySet<PreviewKey>>(() => new Set(rows.map((r) => r.key)));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const toggle = (key: PreviewKey) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  if (rows.length === 0) {
    return (
      <Stack>
        <Notice tone="info" live>
          {t.nothingFound}
        </Notice>
        <div>
          <Button variant="secondary" onClick={onRetry}>
            {t.again}
          </Button>
        </div>
      </Stack>
    );
  }

  return (
    <Stack>
      <Stack gap="tight">
        <h3 ref={heading} tabIndex={-1} className="text-headline text-ink focus:outline-none">
          {t.previewTitle}
        </h3>
        <p className="text-body text-muted">{t.previewLead}</p>
      </Stack>
      <div role="group" aria-label={t.previewLegend} className="flex flex-col">
        {rows.map((row) => (
          <Checkbox key={row.key} name={`assist-${row.key}`} label={`${row.label}: ${row.value}`} checked={checked.has(row.key)} onChange={() => toggle(row.key)} />
        ))}
      </div>
      {checked.size === 0 && <p className="text-body text-ink">{t.nothingChecked}</p>}
      <FormError error={error} />
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" pending={pending} disabled={checked.size === 0} onClick={() => onApply(pickFields(result.draft, checked))}>
          {t.apply}
        </Button>
        <Button variant="quiet" disabled={pending} onClick={onRetry}>
          {t.again}
        </Button>
      </div>
    </Stack>
  );
}
