import type { PreContractFlow, ProjectStatus } from "@/generated/prisma/enums";
import { formatDate, formatDateTime, formatDays, formatMonths } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { formatMoney, type StatusTone } from "@/kit";
import { kztToTiyn } from "@/modules/payments/client";
import type { ClientRequest, PreContractView } from "@/modules/requests";
import { FLOW_STEPS, wholeKzt, type FlowStep } from "@/modules/requests/client";
import { to } from "../../../_shell/paths";
import { flowView, type FlowView } from "../../../deals/[id]/_parts/flow-view";
import type { DetailRow, NowView } from "./card-view";

// Доофертные шаги заявки глазами покупателя (сценарии до оферты, флаг preContractFlows; чистая логика без React и базы) —
// перенос `StatusPanel`, `ChosenPanel`, `MeasuringPanel`, `AgreePanel` и `PreContractClient` v1: замер помещения, залог за
// выезд, замер мастером, итоговая цена, проект, согласие на оферту, «сделка не состоится». Шаг и текущий этап — из
// `getClientRequest` модуля requests (`pre`, `chosen`, `measurement`); правил переходов здесь нет. Суммы модуля — целые
// тенге; на экран — через тиыны (`kztToTiyn`, `formatMoney`). Флаг выключен — `pre` модуль не отдаёт, блоков нет.

const t = ru.app.buyerPreContract;

type Pre = PreContractView;
type Project = Pre["projects"][number];
export type BuyerPreInput = Pick<ClientRequest, "id" | "status" | "pre" | "chosen" | "measurement" | "deal">;

/** Версия проекта (как `ProjectView` v1): статус, материалы, расшифровка с итогом, срок и гарантия, свой комментарий. */
export type ProjectCardView = {
  version: string;
  status: { text: string; tone: StatusTone };
  materials: string;
  lines: { title: string; amountTiyn: bigint }[];
  totalTiyn: bigint;
  rows: { label: string; value: string }[];
  changeNote: string | null;
};

/** Итоговая стоимость (как `ContractSummary` v1): расшифровка утверждённого проекта или одна цена. */
export type SummaryView = { lines: { title: string; amountTiyn: bigint }[]; total: { label: string; amountTiyn: bigint }; rows: { label: string; value: string }[] };

/** Действие шага (его главная кнопка — в доке): отметка залога, решение по проекту, согласие на оферту. */
export type BuyerPreBlock =
  | { kind: "deposit"; offerId: string }
  | { kind: "decide"; projectId: string; afterOffer: boolean }
  | { kind: "agree"; requestId: string };

export type BuyerPreView = {
  /** «Сейчас / Дальше» шага; `null` — как у карточки без сценария (`nowView`). */
  now: { title: string; body?: string; next?: string } | null;
  /** Этапы заявки сценария (те же, что у мастера и на карточке сделки). */
  flow: FlowView | null;
  /** Пометка у предложений: по чьим размерам считали цену. */
  sizes: string | null;
  /** Строки «Что в заявке» о замере помещения. */
  siteRows: DetailRow[];
  /** Итог замера мастером: итоговая цена и комментарий. */
  measured: { label: string; value: string; stacked: boolean }[] | null;
  /** Перед согласием: что сказать об оферте (допуск «оферты до замера») и итоговая стоимость с порядком оплаты. */
  agree: { terms: string | null; summary: SummaryView; payment: string } | null;
  /** Проект: версия (или её ожидание) и пояснение к допуску. */
  project: { card: ProjectCardView | null; notes: string[] } | null;
  block: BuyerPreBlock | null;
  /** «Сделка не состоится» (вторичное, с подтверждением): замер назначен или выполнен. */
  noDeal: { measurementId: string; fee: string | null } | null;
  /** Ссылка шага, когда действия шага нет («Открыть предложение»). */
  link: { label: string; href: string } | null;
};

const money = (kzt: number): string => formatMoney(kztToTiyn(kzt));

const STATUS_TONE: Record<ProjectStatus, StatusTone> = { SUBMITTED: "warn", APPROVED: "accent", CHANGES_REQUESTED: "neutral" };

export function projectCard(p: Project): ProjectCardView {
  return {
    version: t.project.version(p.version),
    status: { text: t.project.status[p.status], tone: STATUS_TONE[p.status] },
    materials: p.materials,
    lines: p.costLines.map((l) => ({ title: l.title, amountTiyn: kztToTiyn(l.amount) })),
    totalTiyn: kztToTiyn(p.totalPrice),
    rows: [
      { label: t.project.durationRow, value: formatDays(p.durationDays) },
      { label: t.project.warrantyRow, value: formatMonths(p.warrantyMonths) },
    ],
    changeNote: p.changeNote,
  };
}

/** Итоговая стоимость: утверждённый проект — строки, срок и гарантия; иначе — одна цена с подписью. */
export function summaryOf(pre: Pre, priceKzt: number, priceLabel: string): SummaryView {
  const p = pre.approvedProject;
  if (!p) return { lines: [], total: { label: priceLabel, amountTiyn: kztToTiyn(priceKzt) }, rows: [] };
  const card = projectCard(p);
  return { lines: card.lines, total: { label: t.agree.projectPrice, amountTiyn: card.totalTiyn }, rows: card.rows };
}

type ProjectStep = { now: NonNullable<BuyerPreView["now"]>; project: NonNullable<BuyerPreView["project"]>; block: BuyerPreBlock | null };

/**
 * Проект (как `ClientProject` v1): ждём мастера, решение по версии, ждём новую версию или утверждён. «Оферта до замера»
 * (проект после оферты): «Сейчас» карточки — сделка, поэтому что с проектом — строкой в разделе проекта, с допуском цены.
 */
export function projectStep(pre: Pre): ProjectStep {
  const afterOffer = !pre.rules.projectBeforeContract;
  const latest = pre.projects[0];
  const tolerance = afterOffer && pre.tolerance ? [t.project.tolerance(money(pre.tolerance.min), money(pre.tolerance.max))] : [];
  const notes = (line: string) => (afterOffer ? [line, ...tolerance] : tolerance);
  const n = t.now;
  if (!latest) return { now: { ...n.projectWait }, project: { card: null, notes: notes(n.projectWait.body) }, block: null };
  const card = projectCard(latest);
  switch (latest.status) {
    case "SUBMITTED":
      return {
        now: { ...n.projectReview },
        project: { card, notes: notes(t.project.leadAfterOffer) },
        block: { kind: "decide", projectId: latest.id, afterOffer },
      };
    case "CHANGES_REQUESTED":
      return { now: { ...n.projectChanges }, project: { card, notes: notes(n.projectChanges.body) }, block: null };
    case "APPROVED":
      return { now: { title: t.project.approved }, project: { card, notes: afterOffer ? [t.project.approvedAfterOffer] : [] }, block: null };
  }
}

/** Согласие на оферту: что сказать об оферте по сценарию, итоговая стоимость, порядок оплаты. */
function agreeOf(pre: Pre, priceKzt: number, priceLabel: string): NonNullable<BuyerPreView["agree"]> {
  const tol = pre.tolerance;
  const terms = tol && !pre.rules.projectBeforeContract ? t.agree.offerFirst(money(tol.price), money(tol.min), money(tol.max)) : null;
  return { terms, summary: summaryOf(pre, priceKzt, priceLabel), payment: t.agree.payment };
}

/** Пометка у предложений: по чьим размерам считали цену (как `SizesBasis` v1). */
export function sizesBadge(pre: Pick<Pre, "rules" | "site">): string | null {
  if (pre.rules.siteMeasure && pre.site?.status === "DONE") return t.sizes.site;
  if (pre.rules.selfMeasure) return t.sizes.self;
  return null;
}

/** Строки о замере помещения замерщиком (как `siteRows` v1): размеры, заметки, дата. Кто замерял — не показывается. */
export function siteRows(pre: Pick<Pre, "site">): DetailRow[] {
  const s = pre.site;
  if (!s || s.status !== "DONE") return [];
  return [
    { label: t.site.sizes, value: ru.requests.facts.sizeValue(s.widthCm ?? undefined, s.heightCm ?? undefined, s.depthCm ?? undefined), stacked: true },
    ...(s.notes ? [{ label: t.site.notes, value: s.notes, stacked: true }] : []),
    ...(s.doneAt ? [{ label: t.site.measuredAt, value: formatDate(s.doneAt), stacked: false }] : []),
  ];
}

/** «Дальше» у пришедших предложений: шаг сценария сразу после выбора мастера («Выберите мастера — затем замер»). */
export function offersNext(flow: PreContractFlow): string {
  const steps: readonly FlowStep[] = FLOW_STEPS[flow];
  const after = steps[steps.indexOf("offers") + 1];
  const name = after ? (t.nextStep as Partial<Record<FlowStep, string>>)[after] : undefined;
  return name ? t.offersNext(name) : t.offersNext(t.nextStep.contract);
}

const EMPTY = { measured: null, agree: null, project: null, block: null, noDeal: null, link: null } as const;

/**
 * Шаг сценария до оферты для своей заявки (как `StatusPanel` v1). `null` — путь ТЗ или флаг выключен (`pre` нет): экран
 * как раньше.
 */
export function buyerPreView(r: BuyerPreInput): BuyerPreView | null {
  const pre = r.pre;
  if (!pre) return null;
  const base = { flow: flowView({ flow: pre.flow, steps: pre.steps, current: pre.current }), sizes: sizesBadge(pre), siteRows: siteRows(pre) };
  const n = t.now;
  const offerHref = r.chosen ? to(`/requests/${encodeURIComponent(r.id)}/offers/${encodeURIComponent(r.chosen.id)}`) : null;
  const fee = r.chosen?.measurementTerms === "FEE_IF_NO_DEAL" && r.chosen.measurementFee ? money(r.chosen.measurementFee) : null;

  switch (r.status) {
    case "PLATFORM_MEASURING":
      // Замерщик назначен — сказать об этом; иначе — общий текст карточки «Ждём замер помещения».
      return { ...base, ...EMPTY, now: pre.site ? { ...ru.app.requestCard.now.siteMeasuring, body: t.site.assigned } : null };
    case "OFFER_CHOSEN": {
      const chosen = r.chosen;
      if (!chosen) return { ...base, ...EMPTY, now: null };
      switch (pre.current) {
        case "deposit": {
          if (pre.deposit?.status === "MARKED_PAID") return { ...base, ...EMPTY, now: { title: n.deposit.title, body: n.deposit.marked, next: n.deposit.next } };
          const amount = money(pre.deposit?.amount ?? pre.depositAmount);
          return { ...base, ...EMPTY, now: { title: n.deposit.title, body: n.deposit.body(amount), next: n.deposit.next }, block: { kind: "deposit", offerId: chosen.id } };
        }
        case "project":
          return { ...base, ...EMPTY, ...projectStep(pre) };
        case "contract": {
          const price = pre.tolerance?.price ?? wholeKzt(chosen.priceTiyn);
          return { ...base, ...EMPTY, now: { ...n.agree }, agree: agreeOf(pre, price, t.agree.price), block: { kind: "agree", requestId: r.id } };
        }
        default:
          return {
            ...base,
            ...EMPTY,
            now: { title: n.chosen.title(chosen.executorLabelGen), body: pre.deposit?.status === "CONFIRMED" ? n.chosen.bodyDeposit : n.chosen.body, next: n.chosen.next },
            link: offerHref ? { label: ru.app.requestCard.now.chosen.action, href: offerHref } : null,
          };
      }
    }
    case "MEASURING": {
      const m = r.measurement;
      if (!m) return { ...base, ...EMPTY, now: null };
      const noDeal = { measurementId: m.id, fee };
      if (m.status !== "DONE" || m.finalPrice === null) {
        return { ...base, ...EMPTY, now: { title: n.scheduled.title, body: n.scheduled.body(formatDateTime(m.scheduledAt)), next: n.scheduled.next }, noDeal };
      }
      const measured = [
        { label: t.measured.finalPrice, value: money(m.finalPrice), stacked: false },
        ...(m.result ? [{ label: t.measured.result, value: m.result, stacked: true }] : []),
      ];
      if (pre.current === "contract") {
        return { ...base, ...EMPTY, now: { ...n.agree }, measured, agree: agreeOf(pre, m.finalPrice, t.agree.finalPrice), block: { kind: "agree", requestId: r.id }, noDeal };
      }
      return { ...base, ...EMPTY, ...projectStep(pre), measured, noDeal };
    }
    case "CONTRACTING":
    case "CLOSED": {
      // «Оферта до замера»: проект утверждается уже по оферте; «Сейчас» — сделка, решение по проекту — главное действие.
      if (pre.rules.projectBeforeContract) return { ...base, ...EMPTY, now: null };
      const step = projectStep(pre);
      return { ...base, ...EMPTY, now: null, project: step.project, block: step.block };
    }
    default:
      return { ...base, ...EMPTY, now: null };
  }
}

/**
 * «Сейчас / Дальше» карточки с шагом сценария: текст шага вместо общего; главное действие — у шага (кнопка в доке), тогда
 * ссылка карточки («Открыть сделку») становится второстепенной. Без шага — как было.
 */
export function withPre(now: NowView, pre: BuyerPreView | null): NowView {
  if (!pre) return now;
  const own = pre.now ? { title: pre.now.title, body: pre.now.body, next: pre.now.next } : { title: now.title, body: now.body, next: now.next };
  const link = pre.now ? pre.link : now.primary;
  const merged: NowView = { kind: now.kind, title: own.title, primary: pre.block ? null : link, secondary: pre.block ? (link ?? now.secondary) : now.secondary, support: now.support };
  if (own.body) merged.body = own.body;
  if (own.next) merged.next = own.next;
  return merged;
}
