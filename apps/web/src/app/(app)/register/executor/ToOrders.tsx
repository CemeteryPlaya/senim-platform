"use client";

import { useTransition } from "react";
import { oneRole } from "@/i18n/ru/one-role";
import { Button, handleActionError, toast, toastActionError } from "@/kit";
import { forgetMasterChoiceAction } from "./actions";

/** «К моим заказам»: выбор «Я мастер» забыт, дальше — главная покупателя. */
export function ToOrders() {
  const [pending, startTransition] = useTransition();
  const leave = () =>
    startTransition(async () => {
      try {
        const res = await forgetMasterChoiceAction({});
        if (!res.ok) toast.error(res.error);
      } catch (e) {
        // Переход на главную сообщения не даёт; сбой связи — тост; устаревшая вкладка — перезагрузка.
        const view = handleActionError(e);
        if (view) toastActionError(view);
      }
    });
  return (
    <Button pending={pending} onClick={leave}>
      {oneRole.ordersFirst.action}
    </Button>
  );
}
