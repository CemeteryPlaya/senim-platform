import type { ReactNode } from "react";
import { hasUnreadAbout } from "@/modules/notifications";
import { MarkRead } from "./MarkRead";

/** Есть непрочитанные уведомления об этом экране — отметка о прочтении (`MarkRead`); нет — ничего, лишнего запроса не будет. */
export async function seenNotices(userId: string, path: string): Promise<ReactNode> {
  return (await hasUnreadAbout(userId, path)) ? <MarkRead path={path} /> : null;
}
