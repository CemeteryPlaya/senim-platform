import { listAuditEvents } from "@/modules/audit";
import { operatorNameOf, type CurrentUser } from "@/modules/identity";
import { db } from "@/platform/db";
import { assertOperator } from "./access";
import { toAuditView, type AuditView } from "./audit-view";
import type { AuditFilterInput } from "./schemas";

const PAGE = 50;

/** Строка журнала с именем сотрудника; у стороны сделки и системы имени нет — экран пишет роль. */
export type AuditRow = AuditView & { actorName: string | null };

const STAFF = new Set(["OPERATOR", "ADMIN"]);

/** Имена сотрудников страницы журнала — одним чтением, без запроса на строку. */
async function withStaffNames(events: AuditView[]): Promise<AuditRow[]> {
  const ids = [...new Set(events.flatMap((e) => (e.actorId !== null && STAFF.has(e.actorRole) ? [e.actorId] : [])))];
  const people = ids.length === 0 ? [] : await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, displayName: true } });
  const names = new Map(people.map((p) => [p.id, operatorNameOf(p)]));
  return events.map((e) => ({ ...e, actorName: (STAFF.has(e.actorRole) && e.actorId !== null && names.get(e.actorId)) || null }));
}

/**
 * Журнал аудита с фильтрами, от новых к старым; следующая страница — события с seq меньше nextBefore.
 * Фильтр по номеру сделки — вся её история (scope deal:<id>); неизвестный номер — пустой список.
 */
export async function searchAudit(
  user: CurrentUser,
  filter: AuditFilterInput,
  pageSize = PAGE,
): Promise<{ events: AuditRow[]; nextBefore: string | null }> {
  assertOperator(user);
  const scope = filter.deal === undefined ? filter.scope : await dealScope(filter.deal);
  if (scope === null) return { events: [], nextBefore: null };
  const found = await listAuditEvents({
    entityType: filter.entityType,
    entityId: filter.entityId,
    scope,
    actorId: filter.actorId,
    actionPrefix: filter.action,
    from: filter.from,
    to: filter.to,
    beforeSeq: filter.before,
    limit: pageSize + 1,
  });
  const events = found.slice(0, pageSize).map(toAuditView);
  return { events: await withStaffNames(events), nextBefore: found.length > pageSize ? events[events.length - 1].seq : null };
}

async function dealScope(number: number): Promise<string | null> {
  const deal = await db.deal.findUnique({ where: { number }, select: { id: true } });
  return deal ? `deal:${deal.id}` : null;
}
