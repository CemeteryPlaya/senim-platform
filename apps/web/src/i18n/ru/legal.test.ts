import { describe, expect, it } from "vitest";
import { brand } from "@/config/brand";
import { company } from "@/config/company";
import { ALL_FILLED, BANK_WORDS, GAP, KINDS, sampleCompany } from "../company-samples";
import { assertNoPlaceholders } from "../placeholders";
import { legal, privacyPolicy, publicOffer, type LegalDocument } from "./legal";

/**
 * Публичная оферта и политика конфиденциальности (чек-лист банка, п. 5): финальная редакция без заглушек и пометок,
 * реквизиты — только из config/company.ts, текст правдив при любом наборе реквизитов и любом виде платёжного партнёра.
 */

const textsOf = (d: LegalDocument): string[] => [d.title, ...(d.edition ? [d.edition] : []), ...d.sections.flatMap((s) => [s.heading, ...s.paragraphs])];
const joined = (d: LegalDocument) => textsOf(d).join("\n");
const BUILDERS = { offer: publicOffer, privacy: privacyPolicy } as const;

describe("оферта и политика: форма документа", () => {
  it.each(Object.entries(BUILDERS))("%s: версия, редакция из company, уникальные якоря, нумерация разделов", (_, build) => {
    const empty = build(sampleCompany(0, null));
    expect(empty.version).toBe("2026-11-30-r1");
    expect(empty.edition).toBeNull();
    expect(build(sampleCompany(ALL_FILLED, "bank")).edition).toBe("30.11.2026");
    const ids = empty.sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
    empty.sections.forEach((s, i) => expect(s.heading.startsWith(`${i + 1}. `), s.heading).toBe(true));
    for (const s of empty.sections) expect(s.paragraphs.length, s.id).toBeGreaterThan(0);
  });

  it("действующие тексты в ru.legal собраны по реквизитам организации", () => {
    expect(legal.offer).toEqual(publicOffer(company));
    expect(legal.privacy).toEqual(privacyPolicy(company));
    expect(legal.offer.title).toBe("Публичная оферта");
    expect(legal.privacy.title).toBe("Политика конфиденциальности");
  });
});

describe("оферта и политика правдивы при любом наборе реквизитов", () => {
  it("без заглушек, пустых «БИН», «null» и следов пропущенных частей; у платёжной организации нет слов о банке", () => {
    const texts = new Set<string>();
    const wrongBankWords: string[] = [];
    for (let mask = 0; mask <= ALL_FILLED; mask++) {
      for (const kind of KINDS) {
        const c = sampleCompany(mask, kind);
        for (const [name, build] of Object.entries(BUILDERS)) {
          const doc = build(c);
          for (const t of textsOf(doc)) texts.add(t);
          if (kind === "payment-organization" && BANK_WORDS.test(joined(doc))) wrongBankWords.push(`${name}, маска ${mask}`);
        }
      }
    }
    assertNoPlaceholders(texts);
    expect([...texts].filter((t) => GAP.test(t) || /БИН\s*[,.]|:\s*$|:\s*[.,]/u.test(t))).toEqual([]);
    expect(wrongBankWords).toEqual([]);
  });

  it("заполненные реквизиты: в обоих документах — наименование, БИН и платёжный партнёр", () => {
    for (const kind of KINDS) {
      const c = sampleCompany(ALL_FILLED, kind);
      for (const build of Object.values(BUILDERS)) {
        const text = joined(build(c));
        expect(text).toContain("ТОО «Образец»");
        expect(text).toContain("БИН 000000000000");
        expect(text).toContain("АО «Образец»");
      }
    }
  });

  it("пустые реквизиты: ничего не выдумано, почта поддержки на месте", () => {
    for (const build of Object.values(BUILDERS)) {
      const text = joined(build(sampleCompany(0, null)));
      expect(text).not.toMatch(/БИН\s+\d|Образ/u);
      expect(text).toContain(brand.support.email);
      expect(text).toContain(`«${brand.name}»`);
    }
  });
});

describe("публичная оферта: деньги и Фаза 1", () => {
  const offers = KINDS.flatMap((kind) => [0, ALL_FILLED].map((mask) => joined(publicOffer(sampleCompany(mask, kind)))));

  it("гарантия 6% с мастера, вниз до тиына; покупатель платит только цену; без «комиссии» и «эскроу»", () => {
    for (const text of offers) {
      expect(text).toContain("Гарантия оплаты и клиента");
      expect(text).toContain("6%");
      expect(text).toMatch(/округляется вниз до тиына/u);
      expect(text).toMatch(/без доплат/u);
      expect(text).not.toMatch(/комисси|эскроу/iu);
    }
  });

  it("деньги покупателя не поступают на счета ТОО; одна оплата и одна выплата", () => {
    for (const text of offers) {
      expect(text).toContain("Деньги покупателя не поступают на счета ТОО");
      expect(text).toMatch(/одним платежом/u);
      expect(text).toMatch(/Авансов и оплаты по этапам нет/u);
    }
  });

  it("Фаза 1: нет замеров, отзывов, ИИ и витрины", () => {
    for (const text of offers) expect(text).not.toMatch(/замер|отзыв|витрин|искусствен|(?<!\p{L})ИИ(?!\p{L})/iu);
  });

  it("банк — «деньги лежат в банке под защитой»; платёжная организация — «на счёте платёжного партнёра»", () => {
    expect(joined(publicOffer(sampleCompany(0, "bank")))).toContain("в банке под защитой");
    expect(joined(publicOffer(sampleCompany(0, null)))).toContain("в банке под защитой");
    expect(joined(publicOffer(sampleCompany(0, "payment-organization")))).toContain("на счёте платёжного партнёра под защитой");
  });

  it("спор и отмена — как в продукте: три решения оператора, отмена после оплаты — только до начала работ", () => {
    const text = offers[0]!;
    expect(text).toContain("продолжить работу");
    expect(text).toContain("вернуть покупателю всю оплаченную сумму");
    expect(text).toContain("разделить сумму");
    expect(text).toMatch(/После начала работ сделка прекращается только решением по спору/u);
    expect(text).toMatch(/контакты сторон видны покупателю и мастеру/iu);
  });
});

describe("политика конфиденциальности", () => {
  const policy = joined(privacyPolicy(sampleCompany(0, null)));

  it("закон, сроки хранения A.3, отзыв за 15 рабочих дней, хранение в РК, шифрование ИИН/БИН и IBAN", () => {
    expect(policy).toContain("«О персональных данных и их защите»");
    expect(policy).toContain("5 лет после закрытия сделки или окончания гарантии");
    expect(policy).toContain("15 рабочих дней");
    expect(policy).toContain("в Республике Казахстан");
    expect(policy).toMatch(/ИИН, БИН и IBAN хранятся только в зашифрованном виде/u);
    expect(policy).toContain("«Мои данные»");
  });

  it("cookie — только те, что ставит приложение: сессия, выбор на входе, тема", () => {
    const cookies = privacyPolicy(sampleCompany(0, null)).sections.find((s) => s.id === "cookies");
    expect(cookies).toBeDefined();
    const text = cookies!.paragraphs.join("\n");
    expect(text).toMatch(/сесси/u);
    expect(text).toMatch(/«Заказать мебель» или «Я мастер»/u);
    expect(text).toMatch(/тем/u);
    expect(text).toMatch(/рекламы и аналитики/u);
  });

  it("заполненные реквизиты: обработчики и уполномоченный орган названы", () => {
    const full = joined(privacyPolicy(sampleCompany(ALL_FILLED, "bank")));
    for (const name of ["ТОО «Подпись»", "ТОО «СМС»", "ТОО «Хостинг»", "Образцова А. Б.", "Комитет по защите персональных данных МЦРИАП РК."]) expect(full).toContain(name);
  });
});
