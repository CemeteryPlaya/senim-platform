"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { oneRole } from "@/i18n/ru/one-role";
import { requestCard } from "@/i18n/ru/app/request-card";
import { ConfirmDialog, Menu, toast } from "@/kit";
import type { Device } from "@/platform/device";
import { outcomeOf } from "../../../_shell/form";
import { cancelRequestAction } from "../actions";

const t = requestCard.actions;

/**
 * «Действия с заявкой» за кнопкой «три точки»: отмена с подтверждением, где названы последствия. Двойное нажатие даёт один
 * эффект: окно подтверждения не принимает второй клик, пока действие идёт, а модуль на повтор отвечает CONFLICT. После
 * отмены экран перерисовывается в состоянии «отменена» и показывает тост; сессия истекла — на вход с возвратом. `noRepeat` —
 * мастер в деле (ADR-023): отправить заявку заново он не сможет, и окно говорит это до отмены.
 */
export function RequestActions({ requestId, offersCount, direct, noRepeat, device }: { requestId: string; offersCount: number; direct: boolean; noRepeat: boolean; device: Device }) {
  const { cancelHint, cancelBody } = noRepeat ? oneRole.oldRequest : t;
  const [open, setOpen] = useState(false);
  // Подтверждение открывает пункт меню, а меню к этому моменту закрыто: фокус после окна возвращаем на кнопку «Действия».
  const menuButton = useRef<HTMLButtonElement>(null);
  const router = useRouter();

  async function cancel(): Promise<boolean> {
    const outcome = outcomeOf(await cancelRequestAction({ requestId }), window.location);
    if (outcome.kind === "leave") {
      window.location.assign(outcome.href);
      return false;
    }
    if (outcome.kind === "error") {
      toast.error(outcome.error);
      // Заявку уже изменили (вторая вкладка): покажем, как есть.
      router.refresh();
      return false;
    }
    toast(t.cancelled);
    router.refresh();
    return true;
  }

  return (
    <>
      <Menu label={t.menu} device={device} triggerRef={menuButton} items={[{ label: t.cancel, hint: cancelHint, tone: "danger", onSelect: () => setOpen(true) }]} />
      <ConfirmDialog
        device={device}
        tone="danger"
        open={open}
        returnFocusTo={menuButton}
        onOpenChange={setOpen}
        title={t.cancelTitle}
        description={cancelBody(offersCount, direct)}
        confirmLabel={t.cancel}
        cancelLabel={t.cancelKeep}
        onConfirm={cancel}
      />
    </>
  );
}
