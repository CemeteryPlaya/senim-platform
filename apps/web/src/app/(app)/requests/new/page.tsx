import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ru } from "@/i18n/ru";
import { aiEnabled, listVisualizations } from "@/modules/ai";
import { listFurnitureTypes } from "@/modules/companies";
import {
  executorTarget,
  flowRules,
  getDraft,
  likeTarget,
  newRequestPath,
  resumeIndex,
  segmentInputOf,
  segmentPriceHints,
  TZ_PATH,
  WIZARD_SCREENS,
} from "@/modules/requests";
import { isWorkingMaster } from "@/modules/identity";
import { getDevice } from "@/platform/device";
import { isAppError } from "@/platform/errors";
import { isEnabled } from "@/platform/features";
import { suggestSegment } from "@/verticals/furniture";
import { GuideMount } from "../../_guides/GuideMount";
import { guideProps } from "../../_guides/screen";
import { pageHref, requireBuyer, requireV2User } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { choicePhotos } from "./choice-photos";
import { OrderRefused } from "./OrderRefused";
import { WizardPlace } from "./WizardPlace";
import { WizardRoom } from "./WizardRoom";
import { WizardSegment } from "./WizardSegment";
import { WizardSend } from "./WizardSend";
import { WizardStart } from "./WizardStart";
import type { WizardBase } from "./WizardFrame";
import { parseAssisted } from "./_ai/ai-view";
import { DescribeAssistant } from "./_ai/DescribeAssistant";
import type { SegmentHintView } from "./_ai/SegmentHint";
import { VisualizationPanel } from "./_ai/VisualizationPanel";
import { advancedFrom, otherType, parseExecutorNumber, parseRepeated, segmentOptions, segmentPriceNote, selfMeasureAdvanced, sendFootnote, summaryRows, typeChoice, wizardBack } from "./steps";

export const metadata: Metadata = { title: ru.app.requests.wizard.metaTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const one = (value: string | string[] | undefined): string | undefined => (typeof value === "string" ? value : undefined);

/** Чужое и несуществующее модуль отдаёт как NOT_FOUND — для страницы это 404; прочие ошибки идут дальше. */
async function orNotFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (e) {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  }
}

/** Подсказка уровня по материалам и размерам черновика (правила вертикали, как `SegmentHint` v1); без сигналов — `null`. */
function segmentHint(details: Parameters<typeof segmentInputOf>[0]): SegmentHintView | null {
  const { segment, reasons } = suggestSegment(segmentInputOf(details));
  return segment ? { segment, reasons } : null;
}

/**
 * Мастер заявки покупателя: пять шагов одного адреса (`?draft=<id>&step=<экран>`, как в v1) — что и стиль → уровень → фото
 * → город и дата → проверка. Черновик сохраняется на каждом шаге; открыть можно сохранённый шаг или любой до него (resumeIndex
 * модуля), «Мои заявки» без шага открывают первый незаполненный. До черновика адрес может нести кому адресована заявка:
 * `like=<работа>` («Хочу похожее») или `executor=<номер>` (профиль мастера) — чужой, несуществующий или свой — 404.
 * Отправленная заявка — на свою карточку. Мастеру в деле (ADR-023) вместо шагов — почему заказать нельзя (`OrderRefused`). Флаг preContractFlows со сценарием «Онлайн-замер» (путь новой заявки —
 * `newRequestPath` модуля, как в v1): на первом шаге — «как замерить» и обязательные размеры, на шаге фото — обязательное
 * фото стены с рулеткой. Флаг `ai` (как в v1, у черновика): «Опишите своими словами» на первом шаге, иллюстрация на фото
 * помещения на шаге фото (есть сохранённые фото). Подсказка уровня по материалам на шаге «Уровень» — без флага, как в v1:
 * её считают правила вертикали, а не ИИ. Флаг
 * `materialsCalculator`: строка о примерной цене в размерах и материалах; вилку по материалам отдаёт `segmentPriceHints`.
 */
export default async function NewRequestPage({ searchParams }: Props) {
  const params = await searchParams;
  const here = pageHref("/requests/new", params);
  const visitor = await requireV2User(here, "CLIENT", "EXECUTOR");
  const working = isWorkingMaster(visitor.executor);
  if (working && visitor.role === "EXECUTOR") return <OrderRefused role="EXECUTOR" />;
  const user = await requireBuyer(here);
  const draftId = one(params.draft);
  const draft = draftId ? await orNotFound(getDraft(user, draftId)) : null;
  if (draft && draft.status !== "DRAFT") redirect(to(`/requests/${encodeURIComponent(draft.id)}`));
  if (working) return <OrderRefused role="CLIENT" draft={draft && { id: draft.id, device: await getDevice() }} />;

  const likeId = draft ? undefined : one(params.like);
  const like = likeId ? await orNotFound(likeTarget(likeId, user)) : null;
  const executorRaw = draft || like ? undefined : one(params.executor);
  const executorNumber = parseExecutorNumber(executorRaw);
  if (executorRaw !== undefined && executorNumber === null) notFound();
  const direct = executorNumber !== null ? await orNotFound(executorTarget(executorNumber, user)) : null;

  const index = resumeIndex(draft, one(params.step));
  const screen = WIZARD_SCREENS[index];
  // Мастер прямой заявки: номер для профиля и подпись модуля (режим показа имени — тот же, что в профиле мастера).
  const profile =
    draft?.target && draft.targetLabel !== null
      ? { publicNumber: draft.target.publicNumber, label: draft.targetLabel }
      : like
        ? { publicNumber: like.executor.publicNumber, label: like.executor.label }
        : direct;
  const device = await getDevice();
  const base: WizardBase = {
    draftId: draft?.id ?? null,
    like: like?.id ?? null,
    executor: direct?.publicNumber ?? null,
    index,
    back: wizardBack(index, draft?.id ?? null, profile),
    direct: profile?.label ?? null,
    device,
    repeated: draft ? parseRepeated(one(params.repeated)) : null,
  };
  // Компонент шага пересоздаётся на каждом шаге и черновике (и после переноса полей помощником — новая метка `assisted`):
  // начальные значения берутся из сохранённого заново.
  const assisted = draft ? parseAssisted(one(params.assisted)) : null;
  const key = `${draft?.id ?? "new"}:${screen}:${assisted ?? ""}`;
  const ai = aiEnabled();
  // Путь новой заявки: в онлайн-замере (только при флаге preContractFlows) нужны размеры и фото с рулеткой.
  const path = await newRequestPath();
  const selfMeasure = path !== TZ_PATH && flowRules(path).selfMeasure;

  if (screen === "start" || !draft) {
    // Подсказки (спека 2026-12-15, §4.2): сценарий «buyer-request-new» — только на первом шаге, его цели стоят там.
    const [types, guides] = await Promise.all([listFurnitureTypes(), guideProps(user, { device, scenario: "buyer-request-new" })]);
    return (
      <>
        <WizardStart
          key={key}
          base={base}
          types={types}
          photos={choicePhotos()}
          initial={{
            type: typeChoice(types, { furnitureTypeId: draft?.furnitureTypeId ?? like?.furnitureTypeId ?? null, customType: draft?.customType ?? null }),
            style: draft?.style ?? like?.style ?? null,
            advanced: selfMeasure ? selfMeasureAdvanced(advancedFrom(draft?.details ?? {})) : advancedFrom(draft?.details ?? {}),
          }}
          selfMeasure={selfMeasure}
          calculator={isEnabled("materialsCalculator")}
          assist={draft && ai ? <DescribeAssistant draftId={draft.id} types={types} applied={assisted !== null} /> : undefined}
        />
        {guides && <GuideMount {...guides} />}
      </>
    );
  }
  switch (screen) {
    case "segment": {
      const prices = await segmentPriceHints(draft.furnitureTypeId, draft.details);
      return (
        <WizardSegment
          key={key}
          base={base}
          initial={draft.segment ?? draft.segmentSuggested ?? draft.target?.segment ?? direct?.segment ?? null}
          options={segmentOptions(prices)}
          priceNote={segmentPriceNote(prices)}
          hint={segmentHint(draft.details)}
        />
      );
    }
    case "room":
      return (
        <WizardRoom
          key={key}
          base={base}
          photos={draft.photos}
          description={draft.details.description ?? ""}
          design={draft.design}
          designConfirmed={draft.designConfirmed}
          selfMeasure={selfMeasure}
          assist={
            ai && draft.photos.length > 0 ? <VisualizationPanel requestId={draft.id} photos={draft.photos} initial={await listVisualizations(user, draft.id)} /> : undefined
          }
        />
      );
    case "place":
      return (
        <WizardPlace
          key={key}
          base={base}
          initial={{ city: draft.city, desiredDate: draft.desiredDate ? draft.desiredDate.toISOString().slice(0, 10) : "" }}
          target={draft.target && { city: draft.target.city, otherType: otherType(draft.furnitureTypeId, draft.target.furniture) }}
        />
      );
    case "send":
      return (
        <WizardSend
          key={key}
          base={{ ...base, draftId: draft.id }}
          rows={summaryRows(draft)}
          photos={draft.photos}
          footnote={sendFootnote(draft.segment, base.direct)}
        />
      );
  }
}
