import { ru } from "@/i18n/ru";
import { ActionDock, ButtonLink, Narrow, NowNext, PageTitle, Stack } from "@/kit";
import type { Device } from "@/platform/device";
import { switchRoleTo } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { DeleteDraft } from "./DeleteDraft";

const t = ru.oneRole.orderRefused;

/**
 * Мастер в деле открыл «Заказать мебель» (ADR-023): почему нельзя и куда дальше — на свою главную, а из роли покупателя — в
 * роль мастера. Черновик с прежних времён отправить уже нельзя, удалить можно.
 */
export function OrderRefused({ role, draft = null }: { role: "CLIENT" | "EXECUTOR"; draft?: { id: string; device: Device } | null }) {
  return (
    <Narrow>
      <Stack gap="section">
        <PageTitle title={ru.app.requests.wizard.metaTitle} back={{ href: to("/"), label: t.back }} />
        <NowNext now={{ title: t.now, body: t.body }} />
        {draft && <DeleteDraft draftId={draft.id} device={draft.device} />}
        <ActionDock>
          {role === "CLIENT" ? <ButtonLink href={switchRoleTo("EXECUTOR")}>{t.toMaster}</ButtonLink> : <ButtonLink href={to("/")}>{t.home}</ButtonLink>}
        </ActionDock>
      </Stack>
    </Narrow>
  );
}
