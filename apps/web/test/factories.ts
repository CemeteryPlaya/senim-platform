import { randomUUID } from "node:crypto";
import type { Role, Segment } from "@/generated/prisma/enums";
import { encryptPii, hashPii, last4 } from "@/platform/crypto";
import { db } from "@/platform/db";
import { kzCheckDigit } from "@/platform/kz-id";
import type { CurrentUser } from "@/modules/identity";

/**
 * Фабрики тестовых данных. Только тестовые ИИН и телефоны (+7 700 000 …).
 * Возвращают CurrentUser — так же, как сервисы получают его из identity.requireUser.
 */
let seq = 0;
const nextPhone = () => `+7700000${String(++seq).padStart(4, "0")}`;
/**
 * Тестовый ИИН с верной контрольной цифрой (identity сверяет ИИН сертификата ЭЦП только с корректным ИИН): дата рождения,
 * цифра века и пола (3 или 4 — если для 3 номер не выдаётся), 4 цифры номера.
 */
function testIin(birthYymmdd: string, n: number): string {
  for (const centuryGender of [3, 4, 5, 6]) {
    const first11 = `${birthYymmdd}${centuryGender}${String(n % 10_000).padStart(4, "0")}`;
    const check = kzCheckDigit(first11);
    if (check !== null) return `${first11}${check}`;
  }
  throw new Error(`нет тестового ИИН для ${n}`);
}

/**
 * Настройки пользователя фабрики. `fullName` — ФИО (по умолчанию «Тест <роль> N»); `identity: false` — без ФИО и ИИН (как
 * новичок после шага имени: ФИО и ИИН указываются при заключении оферты); `emailVerified: true` — подтверждённая почта
 * (в проекции заданы и `email`, и `emailVerifiedAt`: projectPerson без адреса снимает подтверждение); `displayName` — имя
 * для обращения.
 */
export type UserOptions = { fullName?: string; roles?: Role[]; identity?: boolean; emailVerified?: boolean; displayName?: string | null };

/**
 * Пользователь в старой базе (проекции). Прежние вызовы — позиционно: `makeUser(role, fullName?, roles?)`; новые —
 * настройками: `makeUser("CLIENT", { identity: false, emailVerified: true })`.
 */
export async function makeUser(role: Role, nameOrOptions: string | UserOptions = {}, roles?: Role[]): Promise<CurrentUser> {
  const options: UserOptions = typeof nameOrOptions === "string" ? { fullName: nameOrOptions } : nameOrOptions;
  const n = seq + 1;
  const withIdentity = options.identity !== false;
  const fullName = withIdentity ? (options.fullName ?? `Тест ${role} ${n}`) : null;
  const iin = withIdentity ? testIin("900101", n) : null;
  const ownRoles = roles ?? options.roles ?? [role];
  const email = options.emailVerified ? `user${n}@example.kz` : null;
  const displayName = options.displayName ?? null;
  const user = await db.user.create({
    // id — UUID, как у пользователей identity (проекция пишет их id; ReviewKyc принимает только UUID).
    data: {
      id: randomUUID(),
      role,
      roles: ownRoles,
      phone: nextPhone(),
      fullName,
      displayName,
      ...(iin && { iinEnc: encryptPii(iin), iinHash: hashPii(iin), iinLast4: last4(iin) }),
      ...(email && { email, emailVerifiedAt: new Date() }),
    },
  });
  // Оператор и администратор — как после входа с пройденной второй ступенью (сейчас).
  const needsMfa = role === "OPERATOR" || role === "ADMIN";
  const mfa = { required: needsMfa, verifiedAt: needsMfa ? new Date() : null };
  return {
    id: user.id,
    role,
    roles: ownRoles,
    phone: user.phone,
    fullName,
    displayName,
    iinLast4: user.iinLast4,
    emailVerified: email !== null,
    executor: null,
    mfa,
    consents: [],
    consentRevocationOpen: false,
  };
}

export async function makeExecutor(
  opts: { segment?: Segment; status?: "PENDING" | "APPROVED" | "REJECTED"; legalName?: string; roles?: Role[] } = {},
): Promise<CurrentUser & { executor: NonNullable<CurrentUser["executor"]> }> {
  const user = await makeUser("EXECUTOR", undefined, opts.roles);
  // ИИН стороны ИП — из уникального телефона: seq после await уже мог увеличить параллельный вызов.
  const bin = testIin("850505", Number(user.phone.slice(-4)));
  const profile = await db.executorProfile.create({
    data: {
      userId: user.id,
      legalForm: "IP",
      legalName: opts.legalName ?? `ИП Тестовый ${seq}`,
      binIinEnc: encryptPii(bin),
      binIinHash: hashPii(bin),
      binIinLast4: last4(bin),
      // Подписант ИП — владелец: ФИО в профиле, ИИН — ИИН профиля (ADR-003).
      signerFullName: user.fullName,
      segment: opts.segment ?? "COMFORT",
      status: opts.status ?? "APPROVED",
    },
  });
  return { ...user, executor: { id: profile.id, publicNumber: profile.publicNumber, status: profile.status } };
}

/** Заказчик: ФИО строкой (прежние вызовы) или настройки makeUser (`{ identity: false }`, `{ emailVerified: true }`). */
export const makeClient = (nameOrOptions?: string | UserOptions) => makeUser("CLIENT", nameOrOptions);

/** Тот же человек в другой активной роли (ADR-004): роль должна быть среди выданных. */
export function actingAs<U extends CurrentUser>(user: U, role: Role): U {
  if (!user.roles.includes(role)) throw new Error(`роль ${role} не выдана`);
  return { ...user, role };
}
export const makeOperator = (name?: string) => makeUser("OPERATOR", name);
/** Администратор (сотрудник, одна роль, второй фактор обязателен). */
export const makeAdmin = (name?: string) => makeUser("ADMIN", name);
