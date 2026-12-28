import { DisputeReason } from "@/generated/prisma/enums";
import { deal as dealApp } from "@/i18n/ru/app/deal";
import { masterDispute } from "@/i18n/ru/app/master-dispute";
import type { DisputePhoto, NextAction } from "@/modules/deal-core";
import type { MoneyBlock } from "@/modules/payments";
import type { DisputeOutcome } from "../../../_parts/deal-summary";
import type { DealSide } from "../../../_shell/side";

/** Тексты спора по стороне: покупатель — `dealApp.dispute`, мастер — `masterDispute` (структура общая). */
export const disputeTexts = (side: DealSide) => (side === "CLIENT" ? dealApp.dispute : masterDispute);

/** Причина спора — словами открывшей стороны: покупатель не видит обвинения мастера, которого тот не выдвигал, и наоборот. */
export function reasonText(reason: DisputeReason, openedBy: DealSide): string {
  return (openedBy === "EXECUTOR" ? masterDispute.reasons : dealApp.dispute.reasons)[reason];
}

/** Позиции спора: своя и другой стороны — по стороне смотрящего. */
export function positionsOf(side: DealSide, dispute: { clientPosition: string | null; executorPosition: string | null }): { mine: string | null; other: string | null } {
  return side === "CLIENT" ? { mine: dispute.clientPosition, other: dispute.executorPosition } : { mine: dispute.executorPosition, other: dispute.clientPosition };
}

type Photo = Pick<DisputePhoto, "id" | "src" | "by">;
export type PhotoGroup = { title: string; photos: { id: string; src: string; alt: string }[] };

/** Фото спора группами «Ваши фото» и «Фото другой стороны»; пустой группы нет. Номера в подписях — сквозные. */
export function photoGroups(side: DealSide, photos: readonly Photo[]): PhotoGroup[] {
  const o = disputeTexts(side).open;
  const mine = photos.filter((photo) => photo.by === side);
  const other = photos.filter((photo) => photo.by !== side);
  const group = (title: string, items: readonly Photo[], before: number): PhotoGroup => ({
    title,
    photos: items.map(({ id, src }, index) => ({ id, src, alt: o.photoAlt(before + index + 1, photos.length) })),
  });
  return [group(o.yourPhotos, mine, 0), group(o.otherPhotos, other, mine.length)].filter((g) => g.photos.length > 0);
}

type Positions = { status: "OPEN" | "RESOLVED"; openedBy: DealSide; clientPosition: string | null; executorPosition: string | null };

/**
 * Строки «Позиции сторон»: открывший спор описал ситуацию при открытии — его позиция «выше», а не «не отправлена». Спор
 * решён — без «пока»: отправить позицию уже нельзя.
 */
export function positionRows(side: DealSide, dispute: Positions): { mine: string; other: string } {
  const o = disputeTexts(side).open;
  const { mine, other } = positionsOf(side, dispute);
  const opener = dispute.openedBy === side;
  const none = dispute.status === "OPEN" ? o.noPosition : o.neverSent;
  return { mine: mine ?? (opener ? o.describedByYou : none), other: other ?? (opener ? none : o.describedByOther) };
}

/** Открывшему, пока он ничего не дописал, — «Дополнить». */
export const canSupplement = (side: DealSide, dispute: Positions): boolean => dispute.openedBy === side && positionsOf(side, dispute).mine === null;

/** Границы текста спора и позиции — те же, что у модуля deal-core (сверяет `dispute-view.test.ts`). */
export const TEXT_MIN = 10;
export const TEXT_MAX = 2000;
/** Сколько фото можно приложить к спору (модуль принимает до 12). */
export const MAX_PHOTOS = 5;

/** Причины спора — перечисление модуля (`DisputeReason`); текст каждой — `dealApp.dispute.reasons[причина]` (сверяет тест). */
export const REASONS: readonly DisputeReason[] = Object.values(DisputeReason);

/** Какой экран показать по состоянию спора: форма, открытый, решённый или карточка сделки. */
export type DisputeScreen = "form" | "open" | "resolved" | "back";

/**
 * Открытый спор — всегда его состояние. Решённый — решение и объяснение оператора, даже если сделка продолжается: больше
 * прочитать их негде. Новый спор после решённого — по явной просьбе (`wantsNew`, `?new=1`), когда модуль разрешает открыть
 * (`can.openDispute`). Спора не было: можно открыть — форма, нельзя — карточка сделки.
 */
export function disputeScreen(dispute: { status: "OPEN" | "RESOLVED" } | null, canOpen: boolean, wantsNew: boolean): DisputeScreen {
  if (dispute?.status === "OPEN") return "open";
  if (dispute && !(canOpen && wantsNew)) return "resolved";
  return canOpen ? "form" : "back";
}

/**
 * Где сделка после решения «продолжить»: мебель сдана и ждёт подписи смотрящего покупателя (`inspect`); он подписал, ждём
 * мастера (`buyerSigned`); мебель сдана, и акт не подписал смотрящий мастер (`masterSigns`); сделка идёт, и новый спор
 * открыть можно (`going`); она уже ушла дальше — мебель принята, сделка отменена (`over`).
 */
export type AfterDispute = "inspect" | "buyerSigned" | "masterSigns" | "going" | "over";

/** Следующий шаг смотрящего (`nextStep`), при котором «после приёмки мебели» — неточно: дело уже в подписях акта. */
const AT_ACT: Partial<Record<NextAction, AfterDispute>> = { signAct: "inspect", waitMasterActSignature: "buyerSigned", signActEcp: "masterSigns" };

export function afterDispute(deal: { next: { action: NextAction }; can: { openDispute: boolean } }): AfterDispute {
  if (!deal.can.openDispute) return "over";
  return AT_ACT[deal.next.action] ?? "going";
}

/**
 * Решение оператора словами стороны. «Продолжить» обещает оплату после приёмки — это правда, пока сделка идёт; позже —
 * только что приостановка снята. «Проверьте мебель ещё раз» — покупателю и только когда мебель сдана: раньше проверять нечего.
 */
export function resolvedText(side: DealSide, outcome: DisputeOutcome, after: AfterDispute): { title: string; body: string } {
  const r = disputeTexts(side).resolved;
  const text = r.outcome[outcome];
  if (outcome !== "CONTINUE" || after === "going") return text;
  if (after === "over") return { title: text.title, body: r.continueOver };
  const { continueInspect, continueSigned } = dealApp.dispute.resolved;
  const atAct = side === "CLIENT" ? { inspect: continueInspect, buyerSigned: continueSigned, masterSigns: null } : { inspect: null, buyerSigned: null, masterSigns: masterDispute.resolved.continueSign };
  return { title: text.title, body: atAct[after] ?? text.body };
}

/** Текст достаточной длины для отправки (короче границы модуля — до отправки покажем подсказку). */
export const textValid = (text: string): boolean => text.trim().length >= TEXT_MIN;

/**
 * Сумма, которая по решению спора вернулась покупателю, — из журнала (`moneyBlock`), ничего не считается. Доля мастера и
 * доход сервиса покупателю не показываются. Пока возврат не проведён или его нет — `null`.
 */
export function resolvedRefund(block: MoneyBlock): bigint | null {
  if (block.kind === "completed") return block.refundedTiyn > 0n ? block.refundedTiyn : null;
  if (block.kind === "refunded") return block.amountTiyn;
  return null;
}

/**
 * Сумма, которую по решению спора получает мастер, — из журнала (`moneyBlock`, оплата мастеру): при разделе, в том числе
 * когда ему отдана вся цена. Полный возврат — мастеру ничего (строки нет), сделка продолжается — оплата как обычно, не
 * решение. Суммы покупателя (возврат, защита) мастеру не показываются.
 */
export function resolvedShare(block: MoneyBlock, outcome: DisputeOutcome): bigint | null {
  return block.kind === "completed" && (outcome === "PARTIAL_SPLIT" || outcome === "FULL_PAYOUT") ? block.paidToMasterTiyn : null;
}
