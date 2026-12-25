"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { Button, CityField, DateField, handleActionError, Notice, toast, toastActionError } from "@/kit";
import { LIMITS, SUGGESTED_CITIES } from "@/modules/requests/client";
import { addDays, todayAstana } from "@/platform/astana";
import { otherCityTyped } from "@/platform/city-key";
import { outcomeOf } from "../../_shell/form";
import { sendToAllAction } from "./actions";
import { WizardFrame, useWizardStep, type WizardBase } from "./WizardFrame";
import { useStepMemory } from "./wizard-memory";

const t = requestsApp.wizard.place;

export type PlaceInitial = { city: string; desiredDate: string };

/** Мастер прямой заявки: его город и не указал ли он другой вид мебели, чем в заявке. */
export type PlaceTarget = { city: string; otherType: boolean };

/**
 * «Показать заявку всем мастерам» у прямой заявки. Город или вид мебели не совпали с мастером — об этом сказано, но
 * отправить ему можно. После нажатия кнопки нет: на её месте ответ, фокус — на нём.
 */
function ToAll({ draftId, target, city }: { draftId: string; target: PlaceTarget; city: string }) {
  const [state, setState] = useState<"ready" | "pending" | "done">("ready");
  const done = useRef<HTMLParagraphElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (state === "done") done.current?.focus();
  }, [state]);

  async function show() {
    setState("pending");
    try {
      const outcome = outcomeOf(await sendToAllAction({ requestId: draftId }), window.location);
      if (outcome.kind === "leave") return window.location.assign(outcome.href);
      if (outcome.kind === "error") toast.error(outcome.error);
      setState(outcome.kind === "error" ? "ready" : "done");
      // Строка «Заявка для…», подпись кнопки отправки и сводка — с сервера.
      router.refresh();
    } catch (e) {
      setState("ready");
      const view = handleActionError(e);
      if (view) toastActionError(view);
    }
  }

  if (state === "done") {
    return (
      <p ref={done} tabIndex={-1} className="text-body text-ink outline-none">
        {t.toAll.done}
      </p>
    );
  }
  const reasons = [otherCityTyped(city, target.city) && t.toAll.otherCity(target.city), target.otherType && t.toAll.otherType].filter((x): x is string => x !== false);
  return (
    <div className="flex flex-col gap-2">
      <div role="status">{reasons.length > 0 && <Notice tone="warn">{[...reasons, t.toAll.advice].join(" ")}</Notice>}</div>
      <div>
        <Button variant="quiet" flush pending={state === "pending"} onClick={show}>
          {t.toAll.action}
        </Button>
      </div>
    </div>
  );
}

/**
 * Шаг 4 «Где и когда?»: город и желаемая дата (ADR-016). Адреса, района, ЖК и точки в заявке нет: адрес покупатель
 * укажет в сделке, его увидит только мастер, с которым заключена оферта. `target` — мастер прямой заявки.
 */
export function WizardPlace({ base, initial, target = null }: { base: WizardBase; initial: PlaceInitial; target?: PlaceTarget | null }) {
  // После «Показать всем» мастера у заявки уже нет, а ответ на его месте остаётся до ухода с шага.
  const [asked] = useState(target);
  const form = useWizardStep("place", base);
  // Несохранённый ввод шага переживает «Назад» и перезагрузку (sessionStorage).
  const [place, setPlace] = useStepMemory(base.draftId, "place", initial);
  const set = (patch: Partial<PlaceInitial>) => setPlace((p) => ({ ...p, ...patch }));
  const e = form.errors;
  // Сегодня по Астане: раньше желаемую дату выбрать нельзя; быстрые сроки считаются от этого дня.
  const [today] = useState(() => todayAstana());
  const quick = [
    { label: t.quickDates.month, value: addDays(today, 30) },
    { label: t.quickDates.twoMonths, value: addDays(today, 60) },
    { label: t.quickDates.noRush, value: "" },
  ];
  return (
    <WizardFrame base={base} title={t.title} lead={t.lead} form={form}>
      <CityField
        label={t.city}
        name="city"
        aria-required
        autoComplete="off"
        suggestions={SUGGESTED_CITIES}
        maxLength={LIMITS.city}
        value={place.city}
        onChange={(city) => set({ city })}
        error={e.city}
      />
      <DateField label={t.date} name="desiredDate" min={today} quick={quick} value={place.desiredDate} onChange={(desiredDate) => set({ desiredDate })} error={e.desiredDate} />
      {asked && base.draftId && <ToAll draftId={base.draftId} target={asked} city={place.city} />}
    </WizardFrame>
  );
}
