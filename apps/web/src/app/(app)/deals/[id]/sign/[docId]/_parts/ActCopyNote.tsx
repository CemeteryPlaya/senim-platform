import { ru } from "@/i18n/ru";
import { Card, Stack, TextLink } from "@/kit";
import { emailStepHref } from "../../../../../email/steps";

const t = ru.app.deal.sign.act;

/**
 * Акт приёмки: копия подписанного акта уходит на подтверждённую почту. Нет почты — одна строка и ссылка «Добавить почту»
 * (экран почты вернёт в сделку, `nextHref`); блокировки подписи нет. Почта есть — ничего не показываем.
 */
export function ActCopyNote({ emailVerified, nextHref }: { emailVerified: boolean; nextHref: string }) {
  if (emailVerified) return null;
  return (
    <Card>
      <Stack gap="tight">
        <p className="text-body text-ink">{t.copyByEmail}</p>
        <TextLink href={emailStepHref("address", nextHref)}>{t.addEmail}</TextLink>
      </Stack>
    </Card>
  );
}
