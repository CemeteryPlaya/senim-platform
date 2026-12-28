import "server-only";
import { isWorkingMaster, type CurrentUser } from "@/modules/identity";
import { invitationsOfExecutor, listMyRequests, myOfferStates } from "@/modules/requests";
import { invitable } from "../../_parts/list-view";
import { inviteView, masterOffer, offerStands, type InviteInput, type InviteView, type OwnInvitable } from "./invite";

/** Не больше стольких своих заказов разбираем для выбора в шторке (открытых тендеров у покупателя бывает несколько). */
const OWN_LIMIT = 20;

/**
 * Приглашение на странице мастера: покупателю — по заказу из адреса (`?request=`, только свой подходящий; мастер уже прислал
 * по нему предложение — ссылка на него), иначе по его подходящим заказам, где предложения этого мастера нет. Гостю и мастеру
 * — ничего. Заказ из адреса ищется среди своих подходящих: чужой, закрытый, не тендер и не путь ТЗ не найдётся. Решает
 * `inviteView`; здесь только чтение, запросов — одинаково при любом числе заказов.
 */
export async function loadInvite(
  user: CurrentUser | null,
  executor: InviteInput["executor"],
  { requestId, offerId }: { requestId: string | null; offerId: string | null },
): Promise<InviteView> {
  if (!user || user.role !== "CLIENT") return { kind: "none" };
  const offers = await myOfferStates(user);
  const offer = masterOffer(offers, { publicNumber: executor.publicNumber, requestId, offerId });
  if (offer) return inviteView({ executor, buyer: true, context: null, own: [], offer });
  // Мастер в деле к прежним заказам никого не приглашает (ADR-023).
  if (isWorkingMaster(user.executor)) return { kind: "none" };
  const open = (await listMyRequests(user)).filter(invitable);
  const context = open.find((r) => r.id === requestId);
  const answered = new Set(offers.filter((o) => o.publicNumber === executor.publicNumber && offerStands(o)).map((o) => o.requestId));
  const shown = context ? [context] : open.filter((r) => !answered.has(r.id)).slice(0, OWN_LIMIT);
  const invited = await invitationsOfExecutor(user, executor.publicNumber, shown.map((r) => r.id));
  const own = shown.map((r): OwnInvitable => ({ id: r.id, number: r.number, title: r.title, segment: r.segment, city: r.city, furniture: r.furniture, invitation: invited.get(r.id) ?? null }));
  return inviteView({ executor, buyer: true, context: context ? own[0] : null, own: context ? [] : own });
}
