"use client";

import { useState } from "react";
import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { CityField, DateField } from "@/kit";
import { LIMITS, SUGGESTED_CITIES } from "@/modules/requests/client";
import { addDays, todayAstana } from "@/platform/astana";
import { WizardFrame, useWizardStep, type WizardBase } from "./WizardFrame";
import { useStepMemory } from "./wizard-memory";

const t = requestsApp.wizard.place;

export type PlaceInitial = { city: string; desiredDate: string };

/**
 * Шаг 4 «Где и когда?»: город и желаемая дата (ADR-016). Адреса, района, ЖК и точки в заявке нет: адрес покупатель
 * укажет в сделке, его увидит только мастер, с которым заключена оферта.
 */
export function WizardPlace({ base, initial }: { base: WizardBase; initial: PlaceInitial }) {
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
    </WizardFrame>
  );
}
