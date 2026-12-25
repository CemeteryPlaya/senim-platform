import { operator } from "@/i18n/ru/app/operator";

const t = operator.identityCheck;

/** Ответ «Показать ИИН полностью» (модуль operator, `IdentityCheck`). */
export type RevealedIdentity = {
  fullName: string | null;
  iin: string | null;
  party: { legalForm: "SELF_EMPLOYED" | "IP" | "TOO"; binIin: string | null; signerFullName: string | null; signerIin: string | null } | null;
};

export type IdentityRow = { label: string; value: string; numeric?: true };

/**
 * Что показать для сверки с удостоверением. ФИО и ИИН аккаунта — всегда; у ТОО — ещё БИН, подписант и его ИИН; у ИП и
 * самозанятого реквизиты повторяют ИИН и ФИО аккаунта, поэтому строка есть, только если они разошлись.
 */
export function identityRows({ fullName, iin, party }: RevealedIdentity): IdentityRow[] {
  const rows: IdentityRow[] = [
    { label: t.fullName, value: fullName ?? t.notSet },
    iin ? { label: t.iin, value: iin, numeric: true } : { label: t.iin, value: t.notSet },
  ];
  if (!party) return rows;
  const { legalForm, binIin, signerFullName, signerIin } = party;
  if (binIin && binIin !== iin) rows.push({ label: legalForm === "TOO" ? t.bin : t.partyIin, value: binIin, numeric: true });
  if (signerFullName && signerFullName !== fullName) rows.push({ label: t.signer, value: signerFullName });
  if (signerIin) rows.push({ label: t.signerIin, value: signerIin, numeric: true });
  return rows;
}
