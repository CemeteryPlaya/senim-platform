// Только для тестов текстов: образцы реквизитов при любом наборе заполненных полей и любом виде платёжного партнёра.
import { brand } from "@/config/brand";
import type { Company, PaymentPartnerKind } from "@/config/company";

/** Строковые реквизиты, которые могут быть пустыми, — по одному биту маски. */
export const OPTIONAL: readonly ((c: Company) => void)[] = [
  (c) => (c.legalName = "ТОО «Образец»"),
  (c) => (c.bin = "000000000000"),
  // Значения с точкой в конце (адрес, инициалы, орган): точка предложения не удваивается.
  (c) => (c.legalAddress = "г. Астана, ул. Образцовая, 1."),
  (c) => (c.pdResponsible.name = "Образцова А. Б."),
  (c) => (c.pdResponsible.phone = "+7 700 000 00 01"),
  (c) => (c.pdResponsible.email = "pd@example.kz"),
  (c) => (c.paymentPartner.name = "АО «Образец»"),
  (c) => (c.processors.signature = "ТОО «Подпись»"),
  (c) => (c.processors.sms = "ТОО «СМС»"),
  (c) => (c.processors.hosting = "ТОО «Хостинг»"),
  (c) => (c.pdAuthority = "Комитет по защите персональных данных МЦРИАП РК."),
  (c) => (c.phone = "+7 700 000 00 02"),
  (c) => (c.documentsEdition = "30.11.2026"),
];
export const ALL_FILLED = (1 << OPTIONAL.length) - 1;
export const KINDS: readonly (PaymentPartnerKind | null)[] = [null, "bank", "payment-organization"];

/** Образец реквизитов: заполнены поля из маски. Пустой образец — локальный, а не живой `company` (его заполнит владелец). */
export function sampleCompany(mask: number, kind: PaymentPartnerKind | null): Company {
  const c: Company = {
    legalName: null,
    bin: null,
    legalAddress: null,
    phone: null,
    email: brand.support.email,
    pdResponsible: { name: null, phone: null, email: null },
    paymentPartner: { name: null, kind },
    processors: { signature: null, sms: null, hosting: null },
    pdAuthority: null,
    documentsEdition: null,
  };
  OPTIONAL.forEach((fill, bit) => {
    if (mask & (1 << bit)) fill(c);
  });
  return c;
}

/** Следы пропущенной части фразы: пробел перед знаком, двойные знаки и точки, тире перед точкой, двойной пробел. */
export const GAP = /\s[,.;]|[,;]\s*[,.;]|\.\.|—\s*[.,;]|\s{2}|«»/u;
/** Слова о банке: у платёжной организации их быть не должно. */
export const BANK_WORDS = /в банке|банку|банк-партн/iu;
