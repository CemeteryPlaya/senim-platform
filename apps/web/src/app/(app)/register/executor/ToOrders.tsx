"use client";

import { useTransition } from "react";
import { oneRole } from "@/i18n/ru/one-role";
import { Button, toast } from "@/kit";
import { forgetMasterChoiceAction } from "./actions";

/** «К моим заказам»: выбор «Я мастер» забыт, дальше — главная покупателя. */
export function ToOrders() {
  const [pending, startTransition] = useTransition();
  const leave = () =>
    startTransition(async () => {
      const res = await forgetMasterChoiceAction({});
      if (!res.ok) toast.error(res.error);
    });
  return (
    <Button pending={pending} onClick={leave}>
      {oneRole.ordersFirst.action}
    </Button>
  );
}
