import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { Card, Explain, Stack } from "@/kit";
import type { Segment } from "@/generated/prisma/enums";
import type { Device } from "@/platform/device";
import { SEGMENT_NAMES } from "@/verticals/furniture/catalog";

const t = requestsApp.wizard.ai.segment;

/** Подсказка уровня по материалам и размерам черновика (`suggestSegment` вертикали): уровень и причины. */
export type SegmentHintView = { segment: Segment; reasons: readonly string[] };

/**
 * Подсказка уровня на шаге «Уровень» (как `SegmentHint` v1, без флага: не ИИ, а правила вертикали): какой уровень подходит по указанным материалам и
 * размерам; «Почему?» — причины по нажатию (шторка на телефоне, поповер на компьютере). Считается правилами вертикали.
 */
export function SegmentHint({ hint, device }: { hint: SegmentHintView; device: Device }) {
  return (
    <Card>
      <Stack gap="tight">
        <h2 className="text-headline text-ink">{t.title}</h2>
        <p className="text-body text-ink">{t.recommend(SEGMENT_NAMES[hint.segment])}</p>
        <div>
          <Explain label={t.why} title={t.whyTitle} device={device}>
            <Stack>
              <ul className="flex list-disc flex-col gap-1 pl-6 text-body text-ink">
                {hint.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p className="text-sub text-muted">{t.note}</p>
            </Stack>
          </Explain>
        </div>
      </Stack>
    </Card>
  );
}
