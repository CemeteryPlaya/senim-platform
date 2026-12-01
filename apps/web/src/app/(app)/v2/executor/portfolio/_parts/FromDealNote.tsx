import { ru } from "@/i18n/ru";
import { Card, Stack, StatusChip, TextLink } from "@/kit";
import { to } from "../../../../_shell/paths";

const t = ru.app.masterPortfolio.fromDeal;

/**
 * Пометка работы из сделки (v1 `FromDealNote`): «Выполнено на …» (зелёный — завершённая сделка), «Ждёт разрешения
 * покупателя» (warn — до разрешения работа видна только мастеру), строка о разрешении и ссылка на сделку.
 */
export function FromDealNote({ dealId, dealNumber, consent }: { dealId: string; dealNumber: number; consent: boolean }) {
  return (
    <Card>
      <Stack gap="tight">
        <div className="flex flex-wrap gap-2">
          <StatusChip tone="accent">{t.mark}</StatusChip>
          {!consent && <StatusChip tone="warn">{t.waitingChip}</StatusChip>}
        </div>
        <p className="text-body text-ink">{consent ? t.consentOk : t.waitingConsent}</p>
        <TextLink href={to(`/deals/${encodeURIComponent(dealId)}`)}>{t.dealLink(dealNumber)}</TextLink>
      </Stack>
    </Card>
  );
}
