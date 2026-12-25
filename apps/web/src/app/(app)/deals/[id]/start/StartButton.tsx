"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { masterSteps } from "@/i18n/ru/app/master-steps";
import { ActionDock, Button, toast } from "@/kit";
import { FormError } from "../../../_shell/FormError";
import { useActionForm } from "../../../_shell/form";
import { startWorkAction } from "./actions";

const t = masterSteps.start;

/**
 * «Начать работу»: последствия — списком на экране, поэтому окна нет. Второе нажатие, пока идёт вызов, не уходит, а модуль
 * делает один переход. Успех — тост и карточка сделки; сделка уже на другом шаге — тоже карточка (её «Сейчас» покажет
 * действующий шаг); другой отказ — над кнопкой.
 */
export function StartButton({ dealId, dealHref }: { dealId: string; dealHref: string }) {
  const router = useRouter();
  const [done, setDone] = useState(false);
  const form = useActionForm(
    async (input: { dealId: string }) => {
      const result = await startWorkAction(input);
      if (!result.ok && result.code === "CONFLICT") {
        toast.error(result.error);
        router.push(dealHref);
      }
      return result;
    },
    {
      toInput: () => ({ dealId }),
      onSuccess: () => {
        setDone(true);
        toast(t.started);
        router.push(dealHref);
      },
    },
  );
  return (
    <>
      <FormError error={form.error} />
      <ActionDock>
        <Button onClick={() => void form.submit(new FormData())} pending={form.pending || done}>
          {t.submit}
        </Button>
      </ActionDock>
    </>
  );
}
