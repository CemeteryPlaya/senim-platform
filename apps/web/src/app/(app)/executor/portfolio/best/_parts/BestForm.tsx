"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { masterPortfolio } from "@/i18n/ru/app/master-portfolio";
import { ActionDock, Button, Card, Checkbox, List, ListItem, Narrow, PhotoSlot, Section, Stack, StatusChip, toast } from "@/kit";
import type { Device } from "@/platform/device";
import { FormError } from "../../../../_shell/FormError";
import { useClientKey } from "../../../../_shell/client-key";
import { useActionForm } from "../../../../_shell/form";
import { LeaveGuard } from "../../../../_shell/LeaveGuard";
import { saveBestAction } from "../actions";
import { initialSelected, isFull, moveRef, refKey, toggleRef, type BestRef } from "./best-view";

const t = masterPortfolio.best;
const FORM = "best-form";
const LIMIT_ID = "best-limit";

export type BestCandidate = {
  kind: "work" | "deal";
  id: string;
  title: string;
  photo: { src: string; alt: string } | null;
  selected: boolean;
  position: number | null;
};

type Props = { candidates: BestCandidate[]; hiddenDeals: number; max: number; backHref: string; device: Device };

/** Список с заголовком раздела, когда списков два; один список делить заголовком не с чем — тогда без него. */
function Group({ title, children }: { title: string | null; children: ReactNode }) {
  if (title) return <Section title={title}>{children}</Section>;
  return <div className="flex min-w-0 flex-col gap-stack-group">{children}</div>;
}

function Thumb({ photo }: { photo: BestCandidate["photo"] }) {
  if (!photo) return null;
  return (
    <div className="w-16 shrink-0">
      <PhotoSlot src={photo.src} alt={photo.alt} ratio="1/1" sizes="64px" />
    </div>
  );
}

/**
 * Выбор лучших работ: сверху выбранные по порядку (стрелки «Выше» и «Ниже» с названием, отметка снимает), ниже — остальные
 * кандидаты (заголовки «Выбрано» и «Можно добавить» — только когда есть оба списка; плашка — только у сделки). Седьмая
 * отметка недоступна, пока не снята одна из выбранных. «Сохранить» — главное действие; после успеха
 * тост и возврат в портфолио.
 */
export function BestForm({ candidates, hiddenDeals, max, backHref, device }: Props) {
  const router = useRouter();
  const byKey = new Map(candidates.map((c) => [refKey(c), c]));
  const [selected, setSelected] = useState<BestRef[]>(() => initialSelected(candidates));
  const [initial] = useState(() => selected.map(refKey).join(","));
  const [done, setDone] = useState(false);
  const retry = useClientKey();
  const form = useActionForm(saveBestAction, {
    toInput: () => ({ items: selected, clientKey: retry.keyFor(selected) }),
    onSuccess: () => {
      retry.done();
      setDone(true);
      toast(t.saved);
      router.replace(backHref);
    },
  });
  // После сдвига: фокус на ту же стрелку перемещённой строки (на краю она отключена — на соседнюю) и объявление места.
  const moved = useRef<{ key: string; dir: "up" | "down" } | null>(null);
  const [announce, setAnnounce] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const m = moved.current;
    if (m === null) return;
    moved.current = null;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-best-row="${CSS.escape(m.key)}"]`);
    const same = row?.querySelector<HTMLButtonElement>(`[data-dir="${m.dir}"]`);
    const other = row?.querySelector<HTMLButtonElement>(`[data-dir="${m.dir === "up" ? "down" : "up"}"]`);
    (same?.disabled ? other : same)?.focus();
    const place = selected.findIndex((r) => refKey(r) === m.key);
    const c = byKey.get(m.key);
    if (place >= 0 && c) setAnnounce(t.moved(c.title, place + 1, selected.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- реагируем только на смену порядка
  }, [selected]);
  const shift = (index: number, dir: "up" | "down") => {
    const ref = selected[index];
    if (!ref) return;
    moved.current = { key: refKey(ref), dir };
    setSelected((s) => moveRef(s, index, dir));
  };

  const dirty = selected.map(refKey).join(",") !== initial;
  const full = isFull(selected, max);
  const chosen = new Set(selected.map(refKey));
  const others = candidates.filter((c) => !chosen.has(refKey(c)));
  const both = selected.length > 0 && others.length > 0;

  function submit(event: FormEvent<HTMLFormElement>) {
    if (done) return event.preventDefault();
    form.onSubmit(event);
  }

  const mark = (c: BestCandidate, extra?: ReactNode) => (
    <div className="flex items-center gap-3 px-card py-3">
      <Thumb photo={c.photo} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Checkbox
          name="best"
          label={c.title}
          aria-label={t.pick(c.title)}
          checked={chosen.has(refKey(c))}
          disabled={!chosen.has(refKey(c)) && full}
          {...(!chosen.has(refKey(c)) && full ? { "aria-describedby": LIMIT_ID } : {})}
          onChange={() => setSelected((s) => toggleRef(s, { kind: c.kind, id: c.id }, max))}
        />
        {c.kind === "deal" && <StatusChip tone="neutral">{t.kind.deal}</StatusChip>}
      </div>
      {extra}
    </div>
  );

  return (
    <Narrow>
      <Stack gap="section">
        <form id={FORM} method="post" onSubmit={submit} noValidate>
          <Stack gap="section">
            <div ref={listRef} className="contents">
            <p className="text-sub text-muted">{t.counter(selected.length, max)}</p>
            <p aria-live="polite" className="sr-only">
              {announce}
            </p>
            {selected.length > 0 && (
              <Group title={both ? t.chosenTitle : null}>
                <Card padded={false}>
                  <List>
                    {selected.map((ref, index) => {
                      const c = byKey.get(refKey(ref));
                      if (!c) return null;
                      return (
                        <ListItem key={refKey(ref)}>
                          <div data-best-row={refKey(ref)}>
                          {mark(
                            c,
                            <div className="flex shrink-0 gap-2">
                              <Button type="button" variant="secondary" size="sm" data-dir="up" aria-label={t.up(c.title)} disabled={index === 0} onClick={() => shift(index, "up")}>
                                <ArrowUp aria-hidden className="size-5" />
                              </Button>
                              <Button type="button" variant="secondary" size="sm" data-dir="down" aria-label={t.down(c.title)} disabled={index === selected.length - 1} onClick={() => shift(index, "down")}>
                                <ArrowDown aria-hidden className="size-5" />
                              </Button>
                            </div>,
                          )}
                          </div>
                        </ListItem>
                      );
                    })}
                  </List>
                </Card>
              </Group>
            )}
            {others.length > 0 && (
              <Group title={both ? t.othersTitle : null}>
                <Card padded={false}>
                  <List>
                    {others.map((c) => (
                      <ListItem key={refKey(c)}>{mark(c)}</ListItem>
                    ))}
                  </List>
                </Card>
                {full && (
                  <p id={LIMIT_ID} className="text-sub text-muted">
                    {t.limit(max)}
                  </p>
                )}
              </Group>
            )}
            {hiddenDeals > 0 && <p className="text-sub text-muted">{t.hiddenDeals(hiddenDeals)}</p>}
            </div>
            <FormError error={form.error} />
          </Stack>
        </form>
        <LeaveGuard dirty={!done && dirty} device={device} />
        <ActionDock>
          <Button type="submit" form={FORM} disabled={done} pending={form.pending}>
            {t.submit}
          </Button>
        </ActionDock>
      </Stack>
    </Narrow>
  );
}
