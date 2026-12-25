import type { Metadata } from "next";
import { ru } from "@/i18n/ru";
import { Card, EmptyState, List, ListRow, PageTitle, Section, Stack } from "@/kit";
import { consentRevocationQueue } from "@/modules/identity";
import { kycQueueSize, listDisputes, listFailedMoney, listMoneyQueue, listRegistrationQueue, listStaleRequests } from "@/modules/operator";
import { requireOperator } from "../_shell/auth";
import { to } from "../_shell/paths";
import { operatorHome } from "./_parts/home";
import { queueOrNull } from "./_parts/queue-or-null";

const t = ru.app.operator.home;

export const metadata: Metadata = { title: t.metaTitle };

/**
 * Главная оператора: первым — что требует внимания (строки-ссылки в очереди: операции банка и отклонённые им, регистрации,
 * открытые споры, документы мастеров, отзывы согласий, заявки без откликов дольше суток); пустые очереди не показываются. Разделы — в меню (слева на
 * компьютере, «Меню» на телефоне). Главной кнопки нет: равноправные очереди, первая строка — самое срочное. «Назад» нет:
 * это дом роли. Документы мастеров и отзывы согласий приходят из identity: не ответил — строка «нет связи», остальная главная работает.
 */
export default async function OperatorHome() {
  const user = await requireOperator(to("/operator"));
  const [money, failed, registrations, kyc, revocations, disputes, stale] = await Promise.all([
    listMoneyQueue(user),
    listFailedMoney(user),
    listRegistrationQueue(user),
    kycQueueSize(user),
    queueOrNull(consentRevocationQueue(user)),
    listDisputes(user),
    listStaleRequests(user, { hours: 24 }),
  ]);
  const now = new Date();
  const home = operatorHome({
    money: money.length,
    failed: failed.length,
    registrations: registrations.length,
    openDisputes: disputes.filter((dispute) => dispute.status === "OPEN").length,
    kyc,
    revocations: revocations && { count: revocations.length, overdue: revocations.filter((item) => item.dueAt < now).length },
    stale: stale.length,
  });

  return (
    <Stack gap="section">
      <PageTitle title={t.title} />
      <Section title={t.todo} id="todo">
        {home.todo.length === 0 ? (
          <EmptyState title={t.allClear} body={t.allClearHint} />
        ) : (
          <Card padded={false}>
            <List>
              {home.todo.map((item) => (
                <ListRow key={item.href} label={item.text} href={item.href} />
              ))}
            </List>
          </Card>
        )}
      </Section>
    </Stack>
  );
}
