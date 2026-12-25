"use client";

import { useState } from "react";
import { kit as kitTexts } from "@/i18n/ru/app/kit";
import { Card, CityField, DateField, Stack } from "@/kit";
import { SUGGESTED_CITIES } from "@/modules/requests/client";
import { addDays, todayAstana } from "@/platform/astana";

const t = kitTexts.showcase.fields;

/** Образцы «Где и когда?»: значения держит экран — город с подсказками (ошибку снимает правка) и дата с частыми сроками. */
export function PlaceSamples() {
  const [city, setCity] = useState("");
  const [wrong, setWrong] = useState({ city: "", fixed: false });
  const [date, setDate] = useState("");
  const [today] = useState(() => todayAstana());
  return (
    <Card>
      <Stack>
        <p className="text-small text-muted">{t.cityTyping}</p>
        <CityField label={t.cityLabel} name="city" suggestions={SUGGESTED_CITIES} value={city} onChange={setCity} />
        <CityField label={t.cityLabel} name="city-error" suggestions={SUGGESTED_CITIES} value={wrong.city} onChange={(next) => setWrong({ city: next, fixed: true })} error={wrong.fixed ? undefined : t.cityError} />
        <p className="text-small text-muted">{t.states.quick}</p>
        <DateField
          label={t.dateLabel}
          name="date-quick"
          min={today}
          value={date}
          onChange={setDate}
          quick={[
            { label: t.dateQuick.month, value: addDays(today, 30) },
            { label: t.dateQuick.twoMonths, value: addDays(today, 60) },
            { label: t.dateQuick.noRush, value: "" },
          ]}
        />
      </Stack>
    </Card>
  );
}
