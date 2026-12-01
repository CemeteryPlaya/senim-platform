import type { ProjectStatus } from "@/generated/prisma/enums";
import { formatDate, formatDateTime, formatDays, formatMonths } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { kztToTiyn } from "@/modules/payments/client";
import type { IncomingRequest, PreContractView } from "@/modules/requests";
import { to } from "../../../../../_shell/paths";
import { flowView, type FlowView } from "../../../../deals/[id]/_parts/flow-view";

// Доофертные шаги заявки глазами мастера (сценарии до оферты, флаг preContractFlows; чистая логика без React и базы) —
// перенос `NextStep` и `PreContractExecutor` v1: залог, назначение замера, итоговая цена, «замер без сделки», проект, ожидание
// согласия покупателя. Шаг и текущий этап — из `getIncomingRequest` модуля requests (`pre`, `myOffer.measurement`); правил
// переходов здесь нет. Суммы модуля — целые тенге; на экран — через тиыны (`kztToTiyn`, `formatMoney`).

const t = ru.app.masterPreContract;

type MyOffer = NonNullable<IncomingRequest["myOffer"]>;
type Project = PreContractView["projects"][number];

/** Черновик формы проекта: прошлая версия (после «Внести изменения») или итоговая цена замера одной строкой. */
export type ProjectDraft = { materials: string; costLines: { title: string; amount: number }[]; durationDays: number; warrantyMonths: number };

export type ProjectBlock =
  | {
      kind: "form";
      offerId: string;
      initial: ProjectDraft;
      isNewVersion: boolean;
      changeNote: string | null;
      /** Допуск цены «оферты до замера» (целые тенге, ±15 % — модуль): итог вне него форма отклоняет сразу у поля. */
      tolerance: { min: number; max: number } | null;
    }
  | {
      kind: "view";
      version: string;
      status: { text: string; tone: "accent" | "neutral" | "warn" };
      materials: string;
      lines: { title: string; amountTiyn: bigint }[];
      totalTiyn: bigint;
      rows: { label: string; value: string }[];
      changeNote: string | null;
    };

/** Действие шага — его рисует экран: подтверждение залога, форма визита, форма итоговой цены, проект. */
export type PreBlock =
  | { kind: "deposit"; offerId: string }
  | { kind: "schedule"; offerId: string }
  | { kind: "complete"; measurementId: string }
  | { kind: "project"; project: Extract<ProjectBlock, { kind: "form" }> };

export type PreView = {
  now: { title: string; body?: string };
  next?: string;
  /** Действие шага; `null` — ждём другую сторону. */
  block: PreBlock | null;
  /** Утверждённый или отправленный проект — показать на шаге ожидания (без формы). */
  shownProject: Extract<ProjectBlock, { kind: "view" }> | null;
  /** «Сделка не состоялась» (вторичное, с подтверждением): замер назначен или выполнен, заявка на замере. */
  noDeal: { measurementId: string } | null;
  /** Сделка создана: «Открыть сделку». */
  dealHref: string | null;
};

const STATUS_TONE: Record<ProjectStatus, "accent" | "neutral" | "warn"> = { SUBMITTED: "neutral", APPROVED: "accent", CHANGES_REQUESTED: "warn" };

const money = (kzt: number): string => formatMoney(kztToTiyn(kzt));

function projectView(p: Project): Extract<ProjectBlock, { kind: "view" }> {
  return {
    kind: "view",
    version: ru.requests.pre.project.version(p.version),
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

/** Проект: форма первой или новой версии (после «Внести изменения»), иначе — отправленная версия и её статус. */
export function projectBlock(pre: PreContractView, offer: MyOffer): ProjectBlock {
  const latest = pre.projects[0];
  if (latest && latest.status !== "CHANGES_REQUESTED") return projectView(latest);
  const price = offer.measurement?.finalPrice ?? Number(offer.priceTiyn / 100n);
  const initial: ProjectDraft = latest
    ? { materials: latest.materials, costLines: latest.costLines, durationDays: latest.durationDays, warrantyMonths: latest.warrantyMonths }
    : { materials: "", costLines: [{ title: "", amount: price }], durationDays: offer.durationDays, warrantyMonths: offer.warrantyMonths };
  const tolerance = pre.tolerance ? { min: pre.tolerance.min, max: pre.tolerance.max } : null;
  return { kind: "form", offerId: offer.id, initial, isNewVersion: latest !== undefined, changeNote: latest?.changeNote ?? null, tolerance };
}

/** «Сейчас» шага проекта: форма, просьба изменить, отправлен, утверждён. */
function projectNow(block: ProjectBlock, afterOffer: boolean, pre: PreContractView): Pick<PreView, "now" | "next"> {
  const n = t.now;
  if (block.kind === "form") {
    if (block.changeNote) return { now: { title: n.changes.title, body: block.changeNote }, next: n.changes.next };
    if (afterOffer && pre.tolerance) return { now: { title: n.projectAfterOffer.title, body: n.projectAfterOffer.body(money(pre.tolerance.min), money(pre.tolerance.max)) } };
    return { now: { title: n.project.title, body: n.project.body }, next: n.project.next };
  }
  if (block.status.tone === "accent") return afterOffer ? { now: { ...n.approvedAfterOffer } } : { now: { title: n.approved.title, body: n.approved.body }, next: n.approved.next };
  return { now: { title: n.sentProject.title, body: n.sentProject.body }, ...(afterOffer ? {} : { next: n.sentProject.next }) };
}

const NONE = { block: null, shownProject: null, noDeal: null, dealHref: null } as const;

/**
 * Шаг сценария до оферты для своего предложения (как `NextStep` v1). `null` — путь ТЗ, предложения нет или форма
 * предложения: тогда экран показывает торг или форму, как раньше.
 */
export function preView(r: Pick<IncomingRequest, "path" | "status" | "pre" | "myOffer">): PreView | null {
  const offer = r.myOffer;
  const pre = r.pre;
  if (!pre || !offer) return null;
  const n = t.now;
  const m = offer.measurement;

  if (offer.status === "SENT") return { ...NONE, now: { title: n.sent.title, body: n.sent.body }, next: n.sent.next };
  if (offer.status === "WITHDRAWN") return { ...NONE, now: { ...n.withdrawn } };
  if (offer.status === "DECLINED") {
    if (m?.status === "NO_DEAL") return { ...NONE, now: { title: n.noDeal.title, ...(m.feeAccrued ? { body: n.noDeal.fee(money(m.feeAccrued)) } : {}) } };
    return { ...NONE, now: { ...n.declined } };
  }

  // ACCEPTED: выбран покупателем.
  const noDeal = m && (m.status === "SCHEDULED" || m.status === "DONE") && r.status === "MEASURING" ? { measurementId: m.id } : null;
  if (r.status === "CONTRACTING" || r.status === "CLOSED") {
    const dealHref = offer.dealId ? to(`/deals/${encodeURIComponent(offer.dealId)}`) : to("/deals");
    // «Оферта до замера»: проект — уже после оферты, цена в пределах допуска.
    if (!pre.rules.projectBeforeContract) {
      const project = projectBlock(pre, offer);
      return { ...projectNow(project, true, pre), block: project.kind === "form" ? { kind: "project", project } : null, shownProject: project.kind === "view" ? project : null, noDeal: null, dealHref };
    }
    return { ...NONE, now: { title: n.deal.title, body: n.deal.body }, next: n.deal.next, dealHref };
  }
  if (pre.current === "deposit") {
    const amount = money(pre.deposit?.amount ?? pre.depositAmount);
    const marked = pre.deposit?.status === "MARKED_PAID";
    return {
      ...NONE,
      now: { title: n.deposit.title, body: marked ? n.deposit.marked(amount) : n.deposit.wait(amount) },
      next: n.deposit.next,
      block: marked ? { kind: "deposit", offerId: offer.id } : null,
    };
  }
  if (!m && pre.current === "measure") return { ...NONE, now: { title: n.schedule.title, body: n.schedule.body }, next: n.schedule.next, block: { kind: "schedule", offerId: offer.id } };
  if (m?.status === "SCHEDULED") {
    return { ...NONE, now: { title: n.scheduled.title(formatDateTime(m.scheduledAt)), body: n.scheduled.body }, next: n.scheduled.next, block: { kind: "complete", measurementId: m.id }, noDeal };
  }
  if (pre.current === "project") {
    const project = projectBlock(pre, offer);
    return { ...projectNow(project, false, pre), block: project.kind === "form" ? { kind: "project", project } : null, shownProject: project.kind === "view" ? project : null, noDeal, dealHref: null };
  }
  // Шаг оферты: ждём согласия покупателя — проект утверждён или («оферта до замера») сразу после выбора.
  if (pre.approvedProject) {
    const project = projectBlock(pre, offer);
    return { ...projectNow(project, false, pre), block: null, shownProject: project.kind === "view" ? project : null, noDeal, dealHref: null };
  }
  return { ...NONE, now: { title: n.offerFirst.title, body: n.offerFirst.body }, next: n.offerFirst.next, noDeal };
}

type ConditionRow = { label: string; value: string; stacked?: true };

/**
 * Своё предложение на доофертном пути (как `OfferSummary` v1): предварительная цена и итоговая после замера — до срока и
 * гарантии, условия замера — после них. `between` — строки срока, гарантии и комментария (`conditionsOf`).
 */
export function offerSummary(offer: Pick<MyOffer, "priceTiyn" | "measurementTerms" | "measurementFee" | "measurement">, between: readonly ConditionRow[]): ConditionRow[] {
  const s = t.summary;
  const final = offer.measurement?.finalPrice ?? null;
  const terms = offer.measurementTerms === "FEE_IF_NO_DEAL" ? s.termsValue.FEE_IF_NO_DEAL(money(offer.measurementFee ?? 0)) : s.termsValue[offer.measurementTerms];
  return [
    { label: s.price, value: formatMoney(offer.priceTiyn) },
    ...(final !== null ? [{ label: s.finalPrice, value: money(final) }] : []),
    ...between,
    { label: s.terms, value: terms, stacked: true },
  ];
}

/** Пометка под заголовком: по чьим размерам считали цену (как `SizesBasis` v1). */
export function sizesBadge(pre: Pick<PreContractView, "rules" | "site"> | null): string | null {
  if (!pre) return null;
  if (pre.rules.siteMeasure && pre.site?.status === "DONE") return t.sizes.site;
  if (pre.rules.selfMeasure) return t.sizes.self;
  return null;
}

/** Строки о замере помещения замерщиком (как `siteRows` v1): размеры, заметки, дата. Кто замерял — не показывается. */
export function siteRows(pre: Pick<PreContractView, "site"> | null): { label: string; value: string; stacked: boolean }[] {
  const s = pre?.site;
  if (!s || s.status !== "DONE") return [];
  return [
    { label: t.site.sizes, value: ru.requests.facts.sizeValue(s.widthCm ?? undefined, s.heightCm ?? undefined, s.depthCm ?? undefined), stacked: true },
    ...(s.notes ? [{ label: t.site.notes, value: s.notes, stacked: true }] : []),
    ...(s.doneAt ? [{ label: t.site.measuredAt, value: formatDate(s.doneAt), stacked: false }] : []),
  ];
}

/** Этапы заявки сценария (те же, что на карточке сделки, Task 6). */
export function preFlow(pre: Pick<PreContractView, "flow" | "steps" | "current"> | null): FlowView | null {
  return pre ? flowView({ flow: pre.flow, steps: pre.steps, current: pre.current }) : null;
}
