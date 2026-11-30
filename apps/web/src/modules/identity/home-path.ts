import type { Role } from "@/generated/prisma/enums";
import { isEnabled } from "@/platform/features";
import { EXECUTOR_REGISTRATION_PATH } from "./return-to";

/**
 * Куда вести после входа, если адреса возврата нет. Маршруты — по таблице владения фазы B. Замерщик — на свои замеры только
 * при флаге preContractFlows; без него замеров нет (экран — 404), и его дом — «Профиль». Отдельно от `return-to.ts`: тот
 * входит и в клиентскую точку модуля, а флаги читаются только на сервере.
 */
export function homePathFor(user: { role: Role; executor: { status: string } | null }): string {
  switch (user.role) {
    case "CLIENT":
      return "/requests";
    case "OPERATOR":
      return "/operator";
    case "MEASURER":
      return isEnabled("preContractFlows") ? "/measurer" : "/profile";
    case "ADMIN":
      // Админка есть только в v2 (v1 заморожен): сразу её адрес v2, иначе вход через v1 вёл бы на 404.
      return "/v2/admin";
    case "EXECUTOR":
      return user.executor?.status === "APPROVED" ? "/executor/requests" : EXECUTOR_REGISTRATION_PATH;
  }
}
