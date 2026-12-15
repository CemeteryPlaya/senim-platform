"use client";

import { useState } from "react";
import { chat as chatTexts } from "@/i18n/ru/app/chat";
import { masterDeal } from "@/i18n/ru/app/master-deal";
import { Button, ConfirmDialog, ContactActions, handleActionError, Stack, toast, toastActionError } from "@/kit";
import type { Device } from "@/platform/device";
import { outcomeOf } from "../../_shell/form";
import { revokeClientPhoneAction, shareClientPhoneAction } from "../actions";
import type { ChatRoomModel } from "./chat-view";

const t = chatTexts.room.phone;

const here = () => ({ pathname: window.location.pathname, search: window.location.search });

type Props = {
  offerId: string;
  view: NonNullable<ChatRoomModel["clientPhone"]>;
  device: Device;
  /** Лента после изменения (ответ действия). */
  onChanged: (model: ChatRoomModel) => void;
};

/**
 * Телефон покупателя в переписке до оферты (флаг clientPhoneConsent, ответ №21, как `ClientPhone` v1). Мастеру — номер
 * («Позвонить», WhatsApp, копирование), пока покупатель его показывает; покупателю — тихая кнопка «Показать мой телефон
 * мастеру» с подтверждением или «Скрыть телефон». Что показывать, решает модуль (`getChat().clientPhone`).
 */
export function ClientPhone({ offerId, view, device, onChanged }: Props) {
  if (view.for === "executor") {
    return (
      <Stack gap="tight">
        <p className="text-sub text-muted">{masterDeal.chat.room.clientPhone}</p>
        <div className="-mx-card">
          <ContactActions phone={view.phone} phoneDisplay={view.display} />
        </div>
      </Stack>
    );
  }
  return <ClientToggle offerId={offerId} shared={view.shared} device={device} onChanged={onChanged} />;
}

function ClientToggle({ offerId, shared, device, onChanged }: { offerId: string; shared: boolean; device: Device; onChanged: Props["onChanged"] }) {
  const [pending, setPending] = useState(false);

  /** `false` — сервер отказал (тост с причиной), окно подтверждения остаётся открытым. */
  async function run(): Promise<boolean> {
    const outcome = outcomeOf(await (shared ? revokeClientPhoneAction : shareClientPhoneAction)({ offerId }), here());
    if (outcome.kind === "leave") {
      window.location.assign(outcome.href);
      return true;
    }
    if (outcome.kind === "error") {
      toast.error(outcome.error);
      return false;
    }
    onChanged(outcome.data);
    return true;
  }

  if (shared) {
    return (
      <div className="flex flex-wrap items-center gap-x-3" aria-live="polite">
        <p className="text-body text-ink">{t.shared}</p>
        <Button
          variant="quiet"
          pending={pending}
          onClick={async () => {
            if (pending) return;
            setPending(true);
            try {
              await run();
            } catch (e) {
              // Сбой связи — тост; устаревшая вкладка — перезагрузка или тост с кнопкой «Обновить».
              const view = handleActionError(e);
              if (view) toastActionError(view);
            } finally {
              setPending(false);
            }
          }}
        >
          {t.revoke}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex">
      <ConfirmDialog
        device={device}
        trigger={
          <Button variant="quiet" flush>
            {t.share}
          </Button>
        }
        title={t.confirmTitle}
        description={t.confirmText}
        confirmLabel={t.confirmYes}
        onConfirm={run}
      />
    </div>
  );
}
