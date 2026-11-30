import { brand } from "@/config/brand";

/**
 * Реквизиты организации и партнёров — единственное место (требования банка к сайту мерчанта: подвал, оферта, политика,
 * согласие берут данные отсюда). Нет значения — `null`: фраза с этим полем опускается, ничего не выдумываем.
 * APP_ENV=prod не стартует, пока обязательные поля пусты (`missingCompanyFields`, platform/env.ts).
 */
export type PaymentPartnerKind = "bank" | "payment-organization";

export type Company = {
  legalName: string | null;
  bin: string | null;
  legalAddress: string | null;
  phone: string | null;
  email: string;
  pdResponsible: { name: string | null; phone: string | null; email: string | null };
  paymentPartner: { name: string | null; kind: PaymentPartnerKind | null };
  processors: { signature: string | null; sms: string | null; hosting: string | null };
  pdAuthority: string | null;
  /** Дата редакции оферты и политики, ДД.ММ.ГГГГ. */
  documentsEdition: string | null;
};

/** Домена продукта пока нет: почта — временный адрес поддержки из brand. */
export const company: Company = {
  legalName: null,
  bin: null,
  legalAddress: null,
  phone: null,
  email: brand.support.email,
  pdResponsible: { name: null, phone: null, email: null },
  paymentPartner: { name: null, kind: null },
  processors: { signature: null, sms: null, hosting: null },
  pdAuthority: null,
  documentsEdition: null,
};

/** Ссылка «написать на почту» организации (поддержка): на телефоне открывает почтовое приложение. */
export const companyMailto = `mailto:${encodeURI(company.email)}`;

/** Пути пустых обязательных полей (`"bin"`, `"pdResponsible.name"`); обязательны все, кроме `email`. */
export function missingCompanyFields(c: Company = company): string[] {
  const missing: string[] = [];
  const walk = (value: unknown, path: string) => {
    if (value !== null && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}.${key}` : key);
      return;
    }
    if (path === "email") return;
    if (value === null || (typeof value === "string" && value.trim() === "")) missing.push(path);
  };
  walk(c, "");
  return missing;
}
