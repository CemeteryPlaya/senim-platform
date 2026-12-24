import type { InvitationStatus, Segment } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import type { OfferPriceState } from "@/modules/requests";
import { to } from "../../../_shell/paths";

const t = ru.app.guest.executor.invite;
const segments = ru.app.guest.executor.segments;

/** Свой заказ покупателя, к которому можно приглашать (открыт, на всех мастеров, путь ТЗ), и что с приглашением этого мастера. */
export type OwnInvitable = { id: string; number: number; title: string; segment: Segment | null; invitation: InvitationStatus | null };

/** Предложение этого мастера по заявке из адреса. */
type OfferRef = { requestId: string; offerId: string };

/**
 * Что показать на странице мастера: ничего, строку состояния (`requestId` — заказ из адреса, к нему ведёт кнопка), кнопку
 * для известного заказа, кнопку с выбором заказа в шторке или ссылку на предложение, которое мастер уже прислал.
 */
export type InviteView =
  | { kind: "none" }
  | { kind: "note"; text: string; requestId?: string }
  | { kind: "offer"; label: string; href: string; offerId: string }
  | { kind: "context"; label: string; requestId: string }
  | { kind: "pick"; label: string; options: { requestId: string; label: string }[] };

type Input = {
  executor: { publicNumber: number; segment: Segment | null };
  /** Вошёл покупатель; гость и мастер приглашать не могут. */
  buyer: boolean;
  /** Свой подходящий заказ из `?request=`; нет — выбор из `own`. */
  context: OwnInvitable | null;
  /** Все свои подходящие заказы покупателя. */
  own: readonly OwnInvitable[];
  /** Предложение этого мастера по заявке из адреса (`masterOffer`). */
  offer?: OfferRef | null;
};

type OfferState = Pick<OfferPriceState, "offerId" | "requestId" | "publicNumber" | "status">;

/** Предложение ждёт решения или принято: приглашать этого мастера к этой заявке уже незачем. */
export const offerStands = (o: Pick<OfferState, "status">): boolean => o.status === "SENT" || o.status === "ACCEPTED";

/**
 * Предложение этого мастера по заявке из адреса: названное в `?offer=` (в любом состоянии — с его экрана и пришли), иначе
 * действующее. `states` — только свои заявки покупателя, поэтому чужой номер в адресе ничего не находит.
 */
export function masterOffer(states: readonly OfferState[], at: { publicNumber: number; requestId: string | null; offerId: string | null }): OfferRef | null {
  const mine = states.filter((o) => o.publicNumber === at.publicNumber && o.requestId === at.requestId);
  return mine.find((o) => o.offerId === at.offerId) ?? mine.find(offerStands) ?? null;
}

/** Уровни мастера и заявки, если известны оба; иначе — без названий: неверный уровень хуже общей фразы. */
function otherSegment(master: Segment | null, wanted: Segment | null | undefined): string {
  return master && wanted ? t.otherSegment(segments[master], segments[wanted]) : t.otherSegmentAny;
}

/** Чистая функция: правила показа приглашения. Решает только вид; права проверяет модуль requests при отправке. */
export function inviteView({ executor, buyer, context, own, offer }: Input): InviteView {
  if (!buyer) return { kind: "none" };
  if (offer) return { kind: "offer", label: t.toOffer, href: to(`/requests/${encodeURIComponent(offer.requestId)}/offers/${encodeURIComponent(offer.offerId)}`), offerId: offer.offerId };
  const same = (r: OwnInvitable) => executor.segment !== null && r.segment === executor.segment;
  if (context) {
    if (!same(context)) return { kind: "note", text: otherSegment(executor.segment, context.segment), requestId: context.id };
    const state = stateOf(context);
    return state ? { kind: "note", text: state.text, requestId: context.id } : { kind: "context", label: t.action(context.number), requestId: context.id };
  }
  const fit = own.filter(same);
  if (fit.length === 0) {
    const wanted = new Set(own.map((r) => r.segment));
    return own.length > 0 ? { kind: "note", text: otherSegment(executor.segment, wanted.size === 1 ? own[0]!.segment : null) } : { kind: "none" };
  }
  const free = fit.filter((r) => r.invitation === null);
  if (free.length > 0) {
    return { kind: "pick", label: t.pick, options: free.map((r) => ({ requestId: r.id, label: t.sheet.option(r.number, r.title) })) };
  }
  return stateOf(fit.find((r) => r.invitation !== "DECLINED") ?? fit[0]!) ?? { kind: "none" };
}

/** Приглашение уже есть: строка состояния; нет — `null`. */
function stateOf(r: OwnInvitable): Extract<InviteView, { kind: "note" }> | null {
  if (r.invitation === null) return null;
  return { kind: "note", text: r.invitation === "DECLINED" ? t.declined(r.number) : t.sent(r.number) };
}
