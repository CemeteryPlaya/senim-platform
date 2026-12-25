import { useEffect, useRef } from "react";
import { masterRegister } from "@/i18n/ru/app/master-register";
import { identity } from "@/i18n/ru/identity";
import { Button, Card, IinField, List, ListRow, Notice, Stack, TextLink } from "@/kit";
import { SUPPORT_HREF } from "../../_shell/support";

const t = masterRegister;
const person = identity.clientIdentity;

/** Замена записанного ИИН (ADR-021): открыто ли поле нового номера и что делают две кнопки. */
export type ReplaceIin = { open: boolean; onOpen: () => void; onKeep: () => void };

type Props = {
  value: string;
  error: string | undefined;
  onChange: (digits: string) => void;
  /** Последние 4 цифры записанного ИИН; `null` — ещё не записан. */
  last4: string | null;
  /** Нет — записанный ИИН уже не изменить: он в сделке или профиль проверен. */
  replace?: ReplaceIin;
};

/**
 * Свой ИИН самозанятого и ИП. Не записан — поле. Записан — последние 4 цифры (отказ сервиса — плашкой под ними) и «Указать
 * другой ИИН»: поле нового номера вместо строки и «Оставить прежний». Фокус идёт за нажатием: в поле и обратно на кнопку; поле
 * убрала сама страница (менять уже нельзя) — на строку с причиной, а не в начало страницы.
 * «ИИН уже в другом профиле» — под полем ссылка в поддержку.
 */
export function OwnIinField({ value, error, onChange, last4, replace }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const open = last4 === null || replace?.open === true;
  const wasOpen = useRef(open);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (pressed.current) root.current?.querySelector<HTMLElement>(open ? "input:not([type=hidden])" : "button")?.focus();
    else if (closed && document.activeElement === document.body) root.current?.focus({ preventScroll: true });
    pressed.current = false;
  }, [open]);
  const press = (act: () => void) => () => {
    pressed.current = true;
    act();
  };
  return (
    <div ref={root} tabIndex={-1}>
      {open ? (
        <div className="flex flex-col items-start">
          <div className="w-full">
            <IinField label={last4 === null ? identity.registration.ownIinLabel : t.name.ownIinNew} name="ownIin" kind="iin" defaultValue={value} error={error} onValueChange={onChange} />
          </div>
          {error === person.iinTaken && <TextLink href={SUPPORT_HREF}>{person.supportLink}</TextLink>}
          {last4 !== null && replace && (
            <Button variant="quiet" flush onClick={press(replace.onKeep)}>
              {t.name.ownIinKeep(last4)}
            </Button>
          )}
        </div>
      ) : (
        <Stack gap="tight">
          <Card padded={false}>
            <List>
              <ListRow label={t.name.ownIin} value={t.check.masked(last4)} />
            </List>
          </Card>
          {error && (
            <Notice tone="danger" live>
              {error}
            </Notice>
          )}
          {replace && (
            <div>
              <Button variant="quiet" flush onClick={press(replace.onOpen)}>
                {t.name.ownIinReplace}
              </Button>
            </div>
          )}
        </Stack>
      )}
    </div>
  );
}
