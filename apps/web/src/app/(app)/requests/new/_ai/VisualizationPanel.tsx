"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { Button, Card, handleActionError, isStaleText, PhotoChoice, PhotoChoiceGroup, PhotoGallery, Section, Stack, StaleNotice, StatusChip, TextArea } from "@/kit";
import { VISUALIZE_PROMPT_MAX, type VisualizationList, type VisualizationView } from "@/modules/ai/client";
import { FormError } from "../../../_shell/FormError";
import { outcomeOf } from "../../../_shell/form";
import { requestVisualizationAction } from "./actions";
import { mergeView, pendingIds, STATUS_TONE } from "./ai-view";

const t = requestsApp.wizard.ai.visual;

export type VisualizationPanelProps = {
  /** Черновик заявки покупателя. */
  requestId: string;
  /** Сохранённые фото помещения этой заявки. */
  photos: readonly { id: string; src: string }[];
  /** Начальный список и остаток лимита — `listVisualizations` модуля ai на сервере. */
  initial: VisualizationList;
  /** Период опроса статуса, мс. */
  pollIntervalMs?: number;
};

const here = () => ({ pathname: window.location.pathname, search: window.location.search });

/**
 * Иллюстрация ИИ на шаге фото (флаг `ai`, как `VisualizationPanel` v1): выбор фото помещения, пожелание, очередь и готовые
 * картинки с пометкой «Иллюстрация ИИ» (вшита в изображение, и подпись под ним). Статус опрашивается тем же маршрутом, что
 * в v1 (`/api/ai/visualizations/<id>`), пока есть иллюстрации в очереди. Своя кнопка — второстепенная: главное действие
 * шага («Дальше») одно, в доке. Рисованного примера «до / после» нет: правила v3 запрещают рисованные картинки.
 */
export function VisualizationPanel({ requestId, photos, initial, pollIntervalMs = 3000 }: VisualizationPanelProps) {
  const [items, setItems] = useState<VisualizationView[]>(initial.items);
  const [remaining, setRemaining] = useState(initial.remaining);
  const [sourceId, setSourceId] = useState(photos[0]?.id ?? "");
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  usePolling(items, setItems, pollIntervalMs);

  const source = photos.find((p) => p.id === sourceId) ?? photos[0];
  const canSubmit = source !== undefined && remaining > 0;

  async function submit() {
    if (pending || !source) return;
    setPending(true);
    setError(null);
    try {
      const outcome = outcomeOf(await requestVisualizationAction({ requestId, sourceFileId: source.id, prompt }), here());
      if (outcome.kind === "leave") return window.location.assign(outcome.href);
      if (outcome.kind === "error") return setError(outcome.fieldErrors.prompt ?? outcome.error);
      setItems((prev) => mergeView(prev, outcome.data));
      setRemaining((r) => Math.max(0, r - 1));
      setPrompt("");
    } catch (e) {
      // Сбой связи — текст у поля; устаревшая вкладка — перезагрузка (`null`) или «Сайт обновился…» с кнопкой «Обновить».
      const view = handleActionError(e);
      if (view) setError(view.text);
    } finally {
      setPending(false);
    }
  }

  return (
    <Section title={t.title}>
      <Card>
        <Stack>
          <p className="text-body text-muted">{t.lead}</p>
          {photos.length > 1 && (
            <PhotoChoiceGroup legend={t.source}>
              {photos.map((p, i) => (
                <PhotoChoice
                  key={p.id}
                  label={t.sourceAlt(i + 1)}
                  name="visualizationSource"
                  value={p.id}
                  photo={{ src: p.src }}
                  checked={source?.id === p.id}
                  onChange={() => setSourceId(p.id)}
                />
              ))}
            </PhotoChoiceGroup>
          )}
          <TextArea
            label={t.prompt}
            name="visualizationPrompt"
            rows={2}
            maxLength={VISUALIZE_PROMPT_MAX}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            {...(error && !isStaleText(error) ? { error } : {})}
          />
          {isStaleText(error) && <StaleNotice />}
          <p className="text-sub text-muted" aria-live="polite">
            {remaining > 0 ? t.remaining(remaining) : t.limitReached}
          </p>
          <div>
            <Button variant="secondary" pending={pending} disabled={!canSubmit} onClick={() => void submit()}>
              {t.submit}
            </Button>
          </div>
          {items.length > 0 && (
            <ul aria-label={t.listLabel} className="m-0 flex list-none flex-col gap-4 p-0">
              {items.map((v, i) => (
                <Item key={v.id} view={v} number={items.length - i} />
              ))}
            </ul>
          )}
        </Stack>
      </Card>
    </Section>
  );
}

function Item({ view, number }: { view: VisualizationView; number: number }) {
  return (
    <li className="flex flex-col gap-2">
      <div aria-live="polite" className="flex flex-wrap items-center gap-2">
        <StatusChip tone={STATUS_TONE[view.status]}>{t.status[view.status]}</StatusChip>
        {view.prompt && <span className="min-w-0 break-words text-body text-ink">{view.prompt}</span>}
      </div>
      {view.status === "FAILED" && view.error && <FormError error={view.error} />}
      {view.results.length > 0 && (
        <>
          <PhotoGallery photos={view.results.map((r) => ({ src: r.url, alt: t.resultAlt(number), caption: t.label }))} layout="strip" label={t.resultAlt(number)} />
          <p className="text-sub text-muted">{t.disclaimer}</p>
        </>
      )}
    </li>
  );
}

/** Опрос статуса иллюстраций в очереди; останавливается, когда все готовы или упали. */
function usePolling(items: VisualizationView[], setItems: Dispatch<SetStateAction<VisualizationView[]>>, intervalMs: number) {
  const waiting = pendingIds(items).join(",");
  // Каждый круг опроса заканчивается новым tick — так следующий круг запускается и при неизменном списке.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      for (const id of waiting.split(",")) {
        const res = await fetch(`/api/ai/visualizations/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
        if (cancelled) return;
        if (!res?.ok) continue;
        const next = (await res.json()) as VisualizationView; // ответ нашего маршрута getVisualization
        if (!cancelled) setItems((prev) => mergeView(prev, next));
      }
      if (!cancelled) setTick((n) => n + 1);
    }, intervalMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [waiting, tick, intervalMs, setItems]);
}
