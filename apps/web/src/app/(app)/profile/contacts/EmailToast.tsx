"use client";

import { useEffect } from "react";
import { profile } from "@/i18n/ru/app/profile";
import { toast } from "@/kit";

const t = profile.contacts;

/** После какого действия с почтой пришли: подтверждена впервые или изменена (`?email=verified` / `?email=changed`). */
export type EmailToastKind = "verified" | "changed";

/**
 * Разовый тост после подтверждения почты: «Почта подтверждена» (первый адрес) или «Почта изменена» (новый вместо прежнего).
 * Убирает `?email=` из адреса без перезагрузки, поэтому при обновлении страницы тост не повторяется.
 */
export function EmailToast({ href, kind }: { href: string; kind: EmailToastKind }) {
  useEffect(() => {
    toast(kind === "verified" ? t.emailVerified : t.emailChanged, { id: `email-${kind}` });
    window.history.replaceState(window.history.state, "", href);
  }, [href, kind]);
  return null;
}
