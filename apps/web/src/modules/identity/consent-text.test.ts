import { describe, expect, it } from "vitest";
import { brand } from "@/config/brand";
import { CONSENT_DOCUMENTS } from "@/i18n/ru/consent";
import { canonicalJson, consentTextSha256, needsConsent } from "./consent-text";

/**
 * Закреплённые хэши текстов согласий: identity хранит версию и SHA-256 показанного текста, поэтому любая правка текста —
 * новая версия. Тест падает, если текст изменился, а версия — нет. Сменили текст — смените `version` в ru/consent.ts и
 * закрепите здесь новую пару (старую редакцию identity хранит в записях согласий). Реквизиты в тексте — из config/company.ts:
 * владелец заполнит их — хэш сменится, нужна новая версия (ожидаемо, спека 2026-11-30, раздел 7).
 */
const PINNED = {
  PD_PROCESSING: { version: "2026-11-30-r2", sha256: "be08461e5dc9d45e86a0bc1f2c67f409a4b926370f2bf29f6831ea32bb276d90" },
  BANK_TRANSFER: { version: "2026-11-30-r1", sha256: "3b2e6807df8601624db1594ef54cd81342650391bbdf1c2dc6122870aaa5c362" },
} as const;

describe("тексты согласий: версия и хэш", () => {
  it.each(["PD_PROCESSING", "BANK_TRANSFER"] as const)("%s: текст не менялся без новой версии (снимок хэша)", (kind) => {
    expect({ version: CONSENT_DOCUMENTS[kind].version, sha256: consentTextSha256(kind) }).toEqual(PINNED[kind]);
  });

  it("хэш — SHA-256 канонического JSON: 64 hex-символа, не зависит от порядка полей", () => {
    expect(consentTextSha256("PD_PROCESSING")).toMatch(/^[0-9a-f]{64}$/);
    expect(canonicalJson({ b: 1, a: [{ d: "x", c: null }] })).toBe(canonicalJson({ a: [{ c: null, d: "x" }], b: 1 }));
    expect(canonicalJson({ b: 1, a: "т" })).toBe('{"a":"т","b":1}');
  });

  it("любая правка текста меняет хэш", () => {
    const doc = CONSENT_DOCUMENTS.PD_PROCESSING;
    const changed = { ...doc, sections: doc.sections.map((s, i) => (i === 0 ? { ...s, body: `${s.body} ` } : s)) };
    expect(canonicalJson(changed)).not.toBe(canonicalJson(doc));
  });

  it("структура A.8: 12 разделов ПДн, 4 — передачи банку; версия и цели — по правилам identity", () => {
    for (const doc of Object.values(CONSENT_DOCUMENTS)) {
      expect(doc).not.toHaveProperty("draft");
      expect(doc.version).toMatch(/^[A-Za-z0-9.-]{1,32}$/);
      expect(doc.purposes.length).toBeGreaterThan(0);
      expect(doc.purposes.length).toBeLessThanOrEqual(32);
      for (const p of doc.purposes) {
        expect(p.trim().length).toBeGreaterThan(0);
        expect(p.length).toBeLessThanOrEqual(200);
      }
    }
    expect(CONSENT_DOCUMENTS.PD_PROCESSING.sections).toHaveLength(12);
    expect(CONSENT_DOCUMENTS.BANK_TRANSFER.sections.map((s) => s.heading)).toEqual(["1. Цель", "2. Какие данные передаются", "3. Банк-партнёр", "4. Срок и отзыв"]);
    // Название продукта — из brand.ts; реквизиты — из config/company.ts (заглушек нет: i18n/no-placeholders.test.ts).
    expect(CONSENT_DOCUMENTS.PD_PROCESSING.sections[0]!.body).toContain(brand.name);
  });
});

describe("needsConsent", () => {
  const current = CONSENT_DOCUMENTS.PD_PROCESSING.version;

  it("нет согласия или только прежняя редакция — нужен экран согласия", () => {
    expect(needsConsent({ role: "CLIENT", consents: [], consentRevocationOpen: false })).toBe(true);
    expect(needsConsent({ role: "EXECUTOR", consents: [{ version: "2020-01-01" }], consentRevocationOpen: false })).toBe(true);
  });

  it("согласие текущей редакции — не нужен (среди нескольких — тоже)", () => {
    expect(needsConsent({ role: "CLIENT", consents: [{ version: "2020-01-01" }, { version: current }], consentRevocationOpen: false })).toBe(false);
  });

  it("Ruling AE: открытая заявка на отзыв — прежней редакции достаточно; без действующего согласия — всё равно нужен", () => {
    expect(needsConsent({ role: "CLIENT", consents: [{ version: "2020-01-01" }], consentRevocationOpen: true })).toBe(false);
    expect(needsConsent({ role: "CLIENT", consents: [], consentRevocationOpen: true })).toBe(true);
  });

  it("сотрудникам площадки (оператор, замерщик) экран не нужен", () => {
    expect(needsConsent({ role: "OPERATOR", consents: [], consentRevocationOpen: false })).toBe(false);
    expect(needsConsent({ role: "MEASURER", consents: [], consentRevocationOpen: false })).toBe(false);
  });
});
