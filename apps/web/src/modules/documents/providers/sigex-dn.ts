/** Разбор DN сертификата SIGEX. ИИН в имя не попадает: в Signature.certSubject только ФИО. */

type Rdn = { oid: string; value: string }[][];

const OID_CN = "2.5.4.3";
const OID_SN = "2.5.4.4";
const OID_G = "2.5.4.42";

function pick(structure: Rdn, oid: string): string | undefined {
  for (const rdn of structure) for (const a of rdn) if (a.oid === oid && a.value.trim() !== "") return a.value;
  return undefined;
}

function clean(s: string): string {
  return s
    .replace(/(?:IIN)?\d{12,}/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** ФИО из subjectStructure: CN, иначе SN + G; любые 12 цифр подряд вырезаются. */
export function subjectName(structure: Rdn): string {
  const cn = pick(structure, OID_CN);
  if (cn) {
    const c = clean(cn);
    if (c) return c;
  }
  const parts = [pick(structure, OID_SN), pick(structure, OID_G)].filter((x): x is string => !!x);
  return clean(parts.join(" "));
}

/** ИИН из userId SIGEX («IIN» + 12 цифр). */
export function iinOf(userId: string): string | undefined {
  const m = /^IIN(\d{12})$/.exec(userId);
  return m ? m[1] : undefined;
}
