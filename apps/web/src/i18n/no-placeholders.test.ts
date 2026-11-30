import { describe, expect, it } from "vitest";
import { brand } from "@/config/brand";
import type { Company, PaymentPartnerKind } from "@/config/company";
import { assertNoPlaceholders, findPlaceholders } from "./placeholders";
import { ru } from "./ru";
import { CONSENT_DOCUMENTS, consentDocuments } from "./ru/consent";

/**
 * Требования банка к сайту мерчанта (п. 3, п. 7): в текстах, которые видят люди, нет заглушек «[…]», пометок «черновик» /
 * «проект» / «требует юридической проверки», слов «демо» и «тест». Проверяются все строки `ru` (функции-шаблоны — нет:
 * их вывод проверяют тесты экранов) и тексты согласий при любом наборе реквизитов. Тексты PDF — в templates.test.ts
 * модуля documents (граница модуля: снаружи шаблоны не импортируются).
 */

/**
 * Пути строк `ru`, где найденное слово — не пометка документа (каждый — с причиной). Новая строка с заглушкой падает.
 */
const DRAFT_STATE = "статус заявки «Черновик» — состояние заявки, а не пометка документа";
/** Ruling P5-5 (как пометка мока в signature-sheet.ts): APP_ENV=prod не стартует с моками, а на стенде сделка, платёж и подпись мока должны выглядеть ненастоящими. */
const MOCK_ONLY = "пометка мока (моки запрещены в prod) — остаётся, чтобы мок не выглядел настоящим";
const ALLOWED_PATHS: ReadonlyMap<string, string> = new Map([
  ["requests.status.DRAFT", DRAFT_STATE],
  ["app.requests.state.draft", DRAFT_STATE],
  ["app.requests.list.draftTitle", DRAFT_STATE],
  // Витрины компонентов (kit, v1 uiKit) показывают плашку с тем же статусом заявки.
  ["common.uiKit.sample.badges.neutral", DRAFT_STATE],
  ["app.kit.showcase.chips.neutral", DRAFT_STATE],
  // Название шага «Проект» (дизайн-проект мебели) в договорённостях до договора — Фаза 2, за флагом; не пометка документа.
  ["requests.pre.steps.project", "шаг «Проект» (дизайн-проект мебели), не пометка документа"],
  // Маска контакта в чате до оферты (инвариант CLAUDE.md): скобки — часть показанной маски, а не незаполненное поле.
  ["companies.chat.maskPlaceholder", "маска скрытого контакта в чате до оферты"],
  ["deal.testDeal", MOCK_ONLY],
  ["payments.block.testPayment", MOCK_ONLY],
  ["payments.history.testMark", MOCK_ONLY],
  ["documents.methods.MOCK.label", MOCK_ONLY],
  ["documents.panel.mockNotice", MOCK_ONLY],
  ["operator.providers.MOCK", MOCK_ONLY],
  ["operator.testMark", MOCK_ONLY],
  ["operator.deals.card.test", MOCK_ONLY],
  ["operator.documents.methods.MOCK", MOCK_ONLY],
  ["operator.settings.providerNames.mock", MOCK_ONLY],
  ["operator.income.testMark", MOCK_ONLY],
  ["app.operatorDeals.providers.MOCK", MOCK_ONLY],
  ["app.operatorDeals.testMark", MOCK_ONLY],
  ["app.operatorDeals.list.providers.MOCK", MOCK_ONLY],
  ["app.operatorDeals.documents.methods.MOCK", MOCK_ONLY],
  ["app.operatorDisputes.card.providers.MOCK", MOCK_ONLY],
  ["app.operatorSettings.settings.providerNames.mock", MOCK_ONLY],
  // Причина отказа вебхука Freedom Pay (песочница, только staging) — в журнале оператора, «тестовый» — термин провайдера.
  ["payments.freedompay.notTestPayment", "термин песочницы Freedom Pay в разборе оператора (только staging)"],
]);

/** Все строковые листья дерева с путём; функции пропускаются. */
function leaves(value: unknown, path: string): { path: string; text: string }[] {
  if (typeof value === "string") return [{ path, text: value }];
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${path}.${i}`));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  return [];
}

/** Строковые реквизиты, которые могут быть пустыми, — по одному биту маски. */
const OPTIONAL: readonly ((c: Company) => void)[] = [
  (c) => (c.legalName = "ТОО «Образец»"),
  (c) => (c.bin = "000000000000"),
  (c) => (c.legalAddress = "г. Астана, ул. Образцовая, 1"),
  (c) => (c.pdResponsible.name = "Образцова Анна"),
  (c) => (c.pdResponsible.phone = "+7 700 000 00 01"),
  (c) => (c.pdResponsible.email = "pd@example.kz"),
  (c) => (c.paymentPartner.name = "АО «Образец Банк»"),
  (c) => (c.processors.signature = "ТОО «Подпись»"),
  (c) => (c.processors.sms = "ТОО «СМС»"),
  (c) => (c.processors.hosting = "ТОО «Хостинг»"),
  (c) => (c.pdAuthority = "Комитет по защите персональных данных"),
];
const KINDS: readonly (PaymentPartnerKind | null)[] = [null, "bank", "payment-organization"];

/** Образец реквизитов: заполнены поля из маски. Пустой образец — локальный, а не живой `company` (его заполнит владелец). */
function sampleCompany(mask: number, kind: PaymentPartnerKind | null): Company {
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

/** Следы пропущенной части фразы: пробел перед знаком, двойные знаки, тире перед точкой, двойной пробел. */
const GAP = /\s[,.;]|[,;]\s*[,.;]|—\s*[.,;]|\s{2}|«»/u;

describe("тексты без заглушек и пометок (чек-лист банка, п. 3 и п. 7)", () => {
  it("все строки ru", () => {
    const bad = leaves(ru, "")
      .filter((l) => !ALLOWED_PATHS.has(l.path))
      .map((l) => ({ path: l.path, found: findPlaceholders(l.text) }))
      .filter((l) => l.found.length > 0);
    expect(bad).toEqual([]);
  });

  it("разрешённые пути существуют и в них действительно есть разрешаемое слово (список не устаревает)", () => {
    const all = new Map(leaves(ru, "").map((l) => [l.path, l.text]));
    for (const path of ALLOWED_PATHS.keys()) {
      expect(all.has(path), path).toBe(true);
      expect(findPlaceholders(all.get(path) ?? "").length, path).toBeGreaterThan(0);
    }
  });

  it("тексты согласий", () => {
    for (const doc of Object.values(CONSENT_DOCUMENTS)) assertNoPlaceholders(leaves(doc, "").map((l) => l.text));
  });

  it("согласия правдивы при любом наборе реквизитов: без заглушек, пустых «БИН», «null» и следов пропущенных частей", () => {
    for (let mask = 0; mask < 1 << OPTIONAL.length; mask++) {
      for (const kind of KINDS) {
        const texts = Object.values(consentDocuments(sampleCompany(mask, kind))).flatMap((doc) => leaves(doc, "").map((l) => l.text));
        assertNoPlaceholders(texts);
        const gaps = texts.filter((t) => GAP.test(t) || /БИН\s*[,.]/u.test(t));
        expect(gaps, `маска ${mask}, вид ${kind}`).toEqual([]);
      }
    }
  });

  it("пустые и заполненные реквизиты: что говорит текст", () => {
    const empty = consentDocuments(sampleCompany(0, null));
    const full = consentDocuments(sampleCompany((1 << OPTIONAL.length) - 1, "bank"));
    expect(empty.PD_PROCESSING.sections[0]!.body).toBe(
      `Собственник и оператор персональных данных — товарищество, которому принадлежит площадка «${brand.name}». Вопросы об обработке персональных данных принимаются по адресу ${brand.support.email}.`,
    );
    expect(full.PD_PROCESSING.sections[0]!.body).toBe(
      `Собственник и оператор персональных данных площадки «${brand.name}» — ТОО «Образец», БИН 000000000000, г. Астана, ул. Образцовая, 1. Лицо, ответственное за организацию обработки персональных данных, — Образцова Анна, +7 700 000 00 01, pd@example.kz.`,
    );
    expect(full.PD_PROCESSING.sections[4]!.body).toContain("б) банку-партнёру АО «Образец Банк» — для открытия счёта");
    expect(full.PD_PROCESSING.sections[4]!.body).toContain("сервису отправки SMS ТОО «СМС»; д) хостинг-провайдеру в Республике Казахстан ТОО «Хостинг»");
    expect(empty.PD_PROCESSING.sections[4]!.body).toContain("б) банку-партнёру — для открытия счёта");
    expect(empty.PD_PROCESSING.sections[9]!.body).toContain(`по адресу ${brand.support.email}.`);
    expect(full.PD_PROCESSING.sections[10]!.body).toMatch(/в уполномоченный орган в сфере защиты персональных данных — Комитет по защите персональных данных\.$/u);
    expect(empty.PD_PROCESSING.sections[10]!.body).toMatch(/в уполномоченный орган в сфере защиты персональных данных\.$/u);
    expect(full.BANK_TRANSFER.sections[2]!.body).toMatch(/^АО «Образец Банк» — банк\. Партнёр обрабатывает/u);
    expect(consentDocuments(sampleCompany(1 << 6, "payment-organization")).PD_PROCESSING.sections[4]!.body).toContain(
      "б) платёжному партнёру — платёжной организации АО «Образец Банк» — для открытия счёта",
    );
    // Сроки хранения — таблица A.3 правового исследования.
    expect(empty.PD_PROCESSING.sections[8]!.body).toContain("5 лет после закрытия сделки или окончания гарантии");
  });
});
