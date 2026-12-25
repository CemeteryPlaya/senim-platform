"use client";

import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { Explain, RadioCard, RadioGroup, Stack } from "@/kit";
import type { Segment } from "@/generated/prisma/enums";
import { SEGMENTS } from "@/modules/requests/client";
import type { Device } from "@/platform/device";
import { SEGMENT_NAMES, segmentMaterials } from "@/verticals/furniture";
import { WizardFrame, useWizardStep, type WizardBase } from "./WizardFrame";
import { useStepMemory } from "./wizard-memory";
import { SegmentHint, type SegmentHintView } from "./_ai/SegmentHint";

const t = requestsApp.wizard.segment;

type Props = {
  base: WizardBase;
  /** Выбранный уровень: сохранённый, подсказанный по материалам или уровень мастера прямой заявки. */
  initial: Segment | null;
  options: { value: Segment; label: string; description: string }[];
  /** Откуда вилки цен (по скольким предложениям, по материалам) или `null`. */
  priceNote: string | null;
  /** Подсказка уровня по материалам и размерам (правила вертикали, без флага) или `null`. */
  hint?: SegmentHintView | null;
};

/** «Чем отличаются уровни» по нажатию: что заметит человек, второй строкой — материалы из справочников вертикали. */
function Differences({ device }: { device: Device }) {
  const d = t.differences;
  return (
    <div>
      <Explain label={d.label} title={d.title} device={device}>
        <Stack>
          {SEGMENTS.map((segment) => {
            const m = segmentMaterials(segment);
            const parts = [
              [d.facades, m.facades],
              [d.countertops, m.countertops],
              [d.hardware, m.hardware],
            ] as const;
            return (
              <div key={segment} className="flex flex-col gap-1">
                <p className="text-body text-ink">
                  <span className="font-semibold">{SEGMENT_NAMES[segment]}.</span> {d.about[segment]}
                </p>
                <p className="text-sub text-muted">
                  {parts
                    .filter(([, names]) => names.length > 0)
                    .map(([label, names]) => `${label}: ${names.join(", ")}`)
                    .join(". ")}
                </p>
              </div>
            );
          })}
        </Stack>
      </Explain>
    </div>
  );
}

/** Шаг 2 «Какой уровень мебели?»: три карточки (что значит уровень и обычная цена по предложениям мастеров). */
export function WizardSegment({ base, initial, options, priceNote, hint = null }: Props) {
  const form = useWizardStep("segment", base);
  const [state, setState] = useStepMemory(base.draftId, "segment", { segment: initial ?? "" });
  const lead = base.direct !== null ? t.leadDirect(base.direct) : t.lead;
  return (
    <WizardFrame base={base} title={t.title} lead={lead} form={form}>
      <Stack>
        {hint && <SegmentHint hint={hint} device={base.device} />}
        <RadioGroup legend={t.legend} legendHidden error={form.errors.segment}>
          {options.map((o) => (
            <RadioCard
              key={o.value}
              label={o.label}
              description={o.description}
              name="segment"
              value={o.value}
              checked={o.value === state.segment}
              onChange={() => setState({ segment: o.value })}
            />
          ))}
        </RadioGroup>
        {priceNote && <p className="text-sub text-muted">{priceNote}</p>}
        <Differences device={base.device} />
      </Stack>
    </WizardFrame>
  );
}
