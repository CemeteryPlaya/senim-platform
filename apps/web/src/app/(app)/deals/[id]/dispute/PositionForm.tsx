"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ActionDock, Button, Card, Stack, TextArea, toast } from "@/kit";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { submitPositionAction } from "./actions";
import type { DealSide } from "../../../_shell/side";
import { disputeTexts, TEXT_MAX, textValid } from "./dispute-view";

const FORM = "position-form";

type Props = { disputeId: string; side: DealSide };

/**
 * «Дополнить» открывшего спор: форма раскрывается по нажатию, отправка — вторичная кнопка (по спору от него ничего не ждут).
 * Кнопка — последняя на странице: без прокрутки форма раскрылась бы под меню вкладок (фокус показывает только курсор).
 */
export function SupplementPosition(props: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) box.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  if (open) {
    return (
      <div ref={box} className="mobile:above-dock">
        <PositionForm {...props} quiet />
      </div>
    );
  }
  return (
    <div>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {disputeTexts(props.side).open.supplement}
      </Button>
    </div>
  );
}

/** Позиция стороны по открытому спору (тексты по стороне): одно поле и «Отправить позицию» — главное действие, у «Дополнить» (`quiet`) вторичное. */
export function PositionForm({ disputeId, side, quiet = false }: Props & { quiet?: boolean }) {
  const o = disputeTexts(side).open;
  const t = quiet ? o.supplementForm : o.positionForm;
  const router = useRouter();
  const [position, setPosition] = useState("");
  const [local, setLocal] = useState<string | undefined>();
  const form = useActionForm(submitPositionAction, {
    toInput: () => ({ disputeId, position }),
    onSuccess: () => {
      toast(t.sent);
      router.refresh();
    },
  });
  const error = local ?? form.fieldErrors.position;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!textValid(position)) {
      setLocal(t.tooShort);
      return;
    }
    setLocal(undefined);
    void form.submit(new FormData());
  }

  return (
    <>
      <Card>
        <form id={FORM} method="post" onSubmit={submit} noValidate>
          <Stack>
            <p className="text-sub text-muted">{t.lead}</p>
            <TextArea label={t.label} name="position" value={position} onChange={(event) => setPosition(event.target.value)} maxLength={TEXT_MAX} rows={5} autoFocus={quiet} {...(error ? { error } : {})} />
            <FormError error={form.error} />
            {quiet && (
              <div>
                <Button type="submit" variant="secondary" pending={form.pending}>
                  {t.submit}
                </Button>
              </div>
            )}
          </Stack>
        </form>
      </Card>
      {!quiet && (
        <ActionDock>
          <Button type="submit" form={FORM} pending={form.pending}>
            {t.submit}
          </Button>
        </ActionDock>
      )}
    </>
  );
}
