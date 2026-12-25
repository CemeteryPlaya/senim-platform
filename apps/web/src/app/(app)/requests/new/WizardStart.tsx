"use client";

import { ChevronDown, LayoutGrid } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { buyerPreContract } from "@/i18n/ru/app/buyer-pre-contract";
import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { requests as requestsTexts } from "@/i18n/ru/requests";
import { Button, Card, cn, HiddenField, LengthField, PhotoChoice, PhotoChoiceGroup, RadioCard, RadioGroup, Select, Stack, TextField } from "@/kit";
import { LIMITS } from "@/modules/requests/client";
import { HowItWorksButton } from "../../_guides/HowItWorksButton";
import { WizardFrame, useWizardStep, type WizardBase } from "./WizardFrame";
import { useStepMemory } from "./wizard-memory";
import {
  COUNTERTOP_OPTIONS,
  CUSTOM,
  FACADE_OPTIONS,
  HARDWARE_OPTIONS,
  OTHER,
  selfMeasureErrors,
  splitTypes,
  STYLE_OPTIONS,
  type AdvancedState,
  type FurnitureType,
} from "./steps";

const t = requestsApp.wizard.start;
const sm = buyerPreContract.wizard;
const facts = requestsTexts.facts;
const ADVANCED_ID = "request-advanced";

type Props = {
  base: WizardBase;
  types: readonly FurnitureType[];
  /** slug типа → адрес фото плитки; типа нет в списке — плитка без фото (заливка со значком). */
  photos: Readonly<Record<string, string>>;
  initial: { type: { main: string; sub: string; custom: string }; style: string | null; advanced: AdvancedState };
  /** Онлайн-замер (флаг preContractFlows, сценарий «Онлайн-замер»): как замерить, размеры обязательны. */
  selfMeasure?: boolean;
  /** Калькулятор материалов (флаг materialsCalculator): под материалами — где будет примерная цена. */
  calculator?: boolean;
  /** Помощник ИИ «Опишите своими словами» (флаг `ai`, есть черновик): под формой шага — у него свои поля и кнопки. */
  assist?: ReactNode;
};

/** Как снять размеры самому (как `SelfMeasureGuide` v1). */
function SelfMeasureGuide() {
  return (
    <Card>
      <Stack>
        <h2 className="text-headline text-ink">{sm.howTitle}</h2>
        <ol className="flex list-decimal flex-col gap-2 pl-6 text-body text-ink">
          {sm.how.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </Stack>
    </Card>
  );
}

/** Размеры и материалы: у каждого «не знаю»; открыт — значения уходят в шаг (скрытое поле `advanced`). */
function Advanced({
  state,
  onChange,
  errors,
  selfMeasure,
  calculator,
}: {
  state: AdvancedState;
  onChange: (patch: Partial<AdvancedState>) => void;
  errors: Record<string, string>;
  selfMeasure: boolean;
  calculator: boolean;
}) {
  return (
    <div id={ADVANCED_ID}>
      <Stack gap="section">
        <HiddenField name="advanced" value="1" />
        {/* Онлайн-замер: размеры нужны — выбора «не знаю» нет, поля открыты сразу. */}
        {selfMeasure ? (
          <>
            <SelfMeasureGuide />
            <HiddenField name="sizeMode" value="known" />
          </>
        ) : (
          <RadioGroup legend={t.sizeLegend}>
            <RadioCard label={t.sizeUnknown} name="sizeMode" value="unknown" checked={!state.sizeKnown} onChange={() => onChange({ sizeKnown: false })} />
            <RadioCard label={t.sizeKnown} name="sizeMode" value="known" checked={state.sizeKnown} onChange={() => onChange({ sizeKnown: true })} />
          </RadioGroup>
        )}
        {state.sizeKnown && (
          <Stack>
            <LengthField label={t.width} name="widthCm" value={state.width} onChange={(width) => onChange({ width })} error={errors.widthCm} />
            <LengthField label={t.height} name="heightCm" value={state.height} onChange={(height) => onChange({ height })} error={errors.heightCm} />
            <LengthField label={t.depth} name="depthCm" value={state.depth} onChange={(depth) => onChange({ depth })} error={errors.depthCm} />
          </Stack>
        )}
        {(
          [
            ["facade", facts.facade, FACADE_OPTIONS],
            ["countertop", facts.countertop, COUNTERTOP_OPTIONS],
            ["hardware", facts.hardware, HARDWARE_OPTIONS],
          ] as const
        ).map(([name, label, options]) => (
          <Select key={name} label={label} name={name} options={options} value={state[name]} onChange={(value) => onChange({ [name]: value })} error={errors[name]} />
        ))}
        {calculator && <p className="text-body text-muted">{t.calculatorHint}</p>}
      </Stack>
    </div>
  );
}

/**
 * Шаг 1 «Что нужно сделать?»: тип мебели фото-плитками 2 × 3 (частые заказы с фото стенда и «Другое» со значком → список
 * справочника или свой вариант; подпись под фото), стиль списком («Не важно» по умолчанию). Размеры и материалы — по
 * кнопке, у каждого «не знаю» (блок «Для продвинутых» v1). Картинок-примеров стилей нет: стиль назван словами. Онлайн-замер
 * (`selfMeasure`, флаг preContractFlows): блок открыт, «как замерить» по шагам, ширина, высота и глубина обязательны.
 */
export function WizardStart({ base, types, photos, initial, selfMeasure = false, calculator = false, assist }: Props) {
  const form = useWizardStep("start", base, selfMeasure ? { check: (fd) => selfMeasureErrors("start", fd) } : {});
  const { popular, rest } = splitTypes(types);
  // Несохранённый ввод шага переживает «Назад» и перезагрузку (sessionStorage).
  const [state, setState] = useStepMemory(base.draftId, "start", { type: initial.type, style: initial.style ?? "", advanced: initial.advanced });
  const { type, style, advanced } = state;
  // Правка складывается внутри: выбранное до гидратации приходит из нескольких полей за один проход.
  const setType = (patch: Partial<typeof type>) => setState((s) => ({ ...s, type: { ...s.type, ...patch } }));
  const setAdvanced = (patch: Partial<AdvancedState>) => setState((s) => ({ ...s, advanced: { ...s.advanced, ...patch } }));
  const more = useRef<HTMLDivElement>(null);
  // Раскрыл человек: блок поднимается к верху экрана — на телефоне он открывается под доком кнопки. Сохранённый и
  // восстановленный блок открыт сразу, страницу он не двигает.
  const byPress = useRef(false);
  useEffect(() => {
    if (!advanced.open || !byPress.current) return;
    byPress.current = false;
    more.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [advanced.open]);
  const e = form.errors;
  const typeError = e.furnitureTypeId;

  return (
    // «Как это работает» — в строке заголовка первого шага (на телефоне; на компьютере кнопка в шапке оболочки).
    <WizardFrame base={base} title={t.title} form={form} footer={assist} action={<HowItWorksButton variant="compact" />} {...(selfMeasure ? { lead: sm.lead } : {})}>
      <PhotoChoiceGroup legend={t.typeLegend} error={type.main === OTHER ? undefined : typeError}>
        {popular.map((item, index) => (
          <PhotoChoice
            key={item.id}
            eager={index < 2}
            label={item.name}
            name="furnitureType"
            value={item.id}
            photo={photos[item.slug] ? { src: photos[item.slug] } : undefined}
            icon={<LayoutGrid aria-hidden className="size-10 text-muted" />}
            checked={type.main === item.id}
            onChange={() => setType({ main: item.id })}
          />
        ))}
        <PhotoChoice
          label={t.other}
          description={t.otherDescription}
          name="furnitureType"
          value={OTHER}
          icon={<LayoutGrid aria-hidden className="size-10 text-muted" />}
          checked={type.main === OTHER}
          onChange={() => setType({ main: OTHER })}
        />
      </PhotoChoiceGroup>
      {type.main === OTHER && (
        <Select
          label={t.otherLabel}
          name="furnitureTypeOther"
          placeholder={t.otherPlaceholder}
          options={[...rest.map((item) => ({ value: item.id, label: item.name })), { value: CUSTOM, label: t.custom }]}
          value={type.sub}
          onChange={(sub) => setType({ sub })}
          error={type.sub === CUSTOM ? undefined : typeError}
        />
      )}
      {type.main === OTHER && type.sub === CUSTOM && (
        <TextField
          label={t.customLabel}
          name="customType"
          autoComplete="off"
          maxLength={LIMITS.customType}
          value={type.custom}
          onChange={(event) => setType({ custom: event.target.value })}
          error={e.customType ?? typeError}
        />
      )}
      <Select label={t.styleLabel} name="style" emptyLabel={t.styleAny} options={STYLE_OPTIONS} value={style} onChange={(next) => setState((s) => ({ ...s, style: next }))} error={e.style} />
      {/* Онлайн-замер: размеры обязательны — блок не сворачивается. */}
      {!selfMeasure && (
        <div ref={more} className="below-top-bar">
          <Button
            variant="quiet"
            flush
            aria-expanded={advanced.open}
            aria-controls={advanced.open ? ADVANCED_ID : undefined}
            onClick={() => {
              byPress.current = !advanced.open;
              setAdvanced({ open: !advanced.open });
            }}
          >
            <span className="inline-flex items-center gap-2">
              {advanced.open ? t.less : t.more}
              <ChevronDown aria-hidden className={cn("size-5 shrink-0 transition-transform duration-200 motion-reduce:transition-none", advanced.open && "rotate-180")} />
            </span>
          </Button>
        </div>
      )}
      {(advanced.open || selfMeasure) && (
        <Advanced state={selfMeasure ? { ...advanced, sizeKnown: true } : advanced} onChange={setAdvanced} errors={e} selfMeasure={selfMeasure} calculator={calculator} />
      )}
    </WizardFrame>
  );
}
