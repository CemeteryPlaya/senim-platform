import type { Role } from "@/generated/prisma/enums";
import { isStaffRole } from "./roles";

/**
 * Шаг входа «Как к вам обращаться?» (`/welcome`, спека входа «телефон + имя», п. 4): нужен заказчику и мастеру, у которых
 * нет ни имени для обращения, ни ФИО (человек, указавший ФИО раньше, шаг не видит). Сотрудникам площадки шаг не нужен.
 */
export function needsName(user: { role: Role; displayName: string | null; fullName: string | null }): boolean {
  return !isStaffRole(user.role) && !user.displayName && !user.fullName;
}
