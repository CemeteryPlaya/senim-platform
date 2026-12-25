"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { Button, ConfirmDialog, toast } from "@/kit";
import type { Device } from "@/platform/device";
import { outcomeOf } from "../../_shell/form";
import { to } from "../../_shell/paths";
import { deleteDraftAction } from "./actions";
import { forgetDraft } from "./wizard-memory";

const t = requestsApp.wizard.remove;

/** «Удалить черновик» под формой шага: с подтверждением; после — список заявок. Ввод шагов стирается только после успеха. */
export function DeleteDraft({ draftId, device }: { draftId: string; device: Device }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const router = useRouter();

  async function remove(): Promise<boolean> {
    const outcome = outcomeOf(await deleteDraftAction({ requestId: draftId }), window.location);
    if (outcome.kind === "leave") {
      window.location.assign(outcome.href);
      return false;
    }
    if (outcome.kind === "error") {
      toast.error(outcome.error);
      // Заявку уже отправили в другой вкладке: страница уведёт на её карточку.
      router.refresh();
      return false;
    }
    forgetDraft(draftId);
    toast(t.done);
    router.replace(to("/requests"));
    return true;
  }

  return (
    <div>
      <Button ref={button} variant="quiet" flush onClick={() => setOpen(true)}>
        {t.action}
      </Button>
      <ConfirmDialog
        device={device}
        tone="danger"
        open={open}
        returnFocusTo={button}
        onOpenChange={setOpen}
        title={t.title}
        description={t.body}
        confirmLabel={t.action}
        cancelLabel={t.keep}
        onConfirm={remove}
      />
    </div>
  );
}
