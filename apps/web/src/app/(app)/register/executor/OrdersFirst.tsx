import { ru } from "@/i18n/ru";
import type { Role } from "@/generated/prisma/enums";
import { ActionDock, ButtonLink, Narrow, NowNext, PageTitle, Stack } from "@/kit";
import { switchRoleTo } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { ToOrders } from "./ToOrders";

const t = ru.oneRole.ordersFirst;

/**
 * Анкеты нет, пока не закончены заказы покупателя (ADR-023); то же проверяет сервер при отправке (`registerExecutor`).
 * Одно действие — к заказам. Покупателя оно ведёт на его главную и забывает выбор «Я мастер» со входа: иначе главная
 * вернула бы сюда. У мастера после отказа активна роль мастера — его заказы открываются через смену роли.
 */
export function OrdersFirst({ role }: { role: Role }) {
  return (
    <Narrow>
      <Stack gap="section">
        <PageTitle title={ru.app.masterRegister.guest.title} />
        <NowNext now={{ title: t.now, body: t.body }} />
        <ActionDock>{role === "CLIENT" ? <ToOrders /> : <ButtonLink href={switchRoleTo("CLIENT", to("/requests"))}>{t.action}</ButtonLink>}</ActionDock>
      </Stack>
    </Narrow>
  );
}
