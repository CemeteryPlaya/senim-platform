"use client";

import { FileText, HandCoins, MessageSquare, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { buyerGuides } from "@/i18n/ru/app/buyer-guides";
import { kit as kitTexts } from "@/i18n/ru/app/kit";
import { Button, Card } from "@/kit";
// Слой подсказок не входит в общий вход `@/kit`: его берут только ленивый `_guides/runtime.tsx` и витрина (сторож 18).
import { Guide, type GuideStep } from "@/kit/Guide";
import { Intro, type IntroCard } from "@/kit/Intro";
import { Milestone } from "@/kit/Milestone";
import type { Device } from "@/platform/device";

const t = kitTexts.showcase.guides;

/** Иконки карточек знакомства покупателя — те же, что в `_guides/runtime.tsx`. */
const ICONS = [FileText, MessageSquare, ShieldCheck, HandCoins] as const;
const CARDS: IntroCard[] = buyerGuides.intro.map((card, i) => ({ icon: ICONS[i] ?? ShieldCheck, title: card.title, body: card.body }));

const STEPS: GuideStep[] = [
  { target: "ui-kit-guide-target", title: t.stepOneTitle, body: t.stepOneBody },
  { target: "ui-kit-guide-actions", title: t.stepTwoTitle, body: t.stepTwoBody },
];

/**
 * Живые образцы знакомства, подсказки на экране и «Готово» (спека 2026-12-15, §4.1–4.5). Окна открываются при
 * монтировании: каждый показ — новый `key`. Отметок здесь нет — это только вид.
 */
export function GuideSamples({ device }: { device: Device }) {
  const [intro, setIntro] = useState(0);
  const [milestone, setMilestone] = useState(0);
  const [guide, setGuide] = useState(0);
  const [guideOn, setGuideOn] = useState(false);
  const stopGuide = () => setGuideOn(false);

  return (
    <div className="flex flex-col gap-4">
      <div data-guide="ui-kit-guide-target" className="rounded-card">
        <Card>
          <p className="text-headline text-ink">{t.targetTitle}</p>
          <p className="mt-1 text-body text-muted">{t.targetBody}</p>
        </Card>
      </div>
      <div data-guide="ui-kit-guide-actions" className="flex flex-wrap gap-3 rounded-card">
        <Button variant="secondary" onClick={() => setIntro((n) => n + 1)}>
          {t.introOpen}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setGuide((n) => n + 1);
            setGuideOn(true);
          }}
        >
          {t.guideOpen}
        </Button>
        <Button variant="secondary" onClick={() => setMilestone((n) => n + 1)}>
          {t.milestoneOpen}
        </Button>
      </div>
      {intro > 0 && <Intro key={`intro-${intro}`} device={device} cards={CARDS} onClose={() => undefined} />}
      {milestone > 0 && (
        <Milestone
          key={`milestone-${milestone}`}
          device={device}
          title={buyerGuides.milestones.paid.title}
          next={buyerGuides.milestones.paid.next}
          onClose={() => undefined}
        />
      )}
      {guideOn && <Guide key={`guide-${guide}`} steps={STEPS} onDone={stopGuide} onAbort={stopGuide} />}
    </div>
  );
}
