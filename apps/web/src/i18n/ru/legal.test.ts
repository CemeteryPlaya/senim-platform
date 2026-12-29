import { describe, expect, it } from "vitest";
import { brand } from "@/config/brand";
import { company } from "@/config/company";
import { ALL_FILLED, BANK_WORDS, GAP, KINDS, sampleCompany } from "../company-samples.test-utils";
import { assertNoPlaceholders } from "../placeholders";
import { consentDocuments } from "./consent";
import { legal, privacyPolicy, publicOffer, type LegalDocument } from "./legal";

/**
 * Публичная оферта и политика конфиденциальности (чек-лист банка, п. 5): финальная редакция без заглушек и пометок,
 * реквизиты — только из config/company.ts, текст правдив при любом наборе реквизитов и любом виде платёжного партнёра.
 */

const textsOf = (d: LegalDocument): string[] => [d.title, ...d.sections.flatMap((s) => [s.heading, ...s.paragraphs])];
const joined = (d: LegalDocument) => textsOf(d).join("\n");
const BUILDERS = { offer: publicOffer, privacy: privacyPolicy } as const;
const VERSIONS = { offer: "2026-12-29-r1", privacy: "2026-12-29-r1" } as const;

describe("оферта и политика: форма документа", () => {
  it.each(Object.entries(BUILDERS))("%s: версия, уникальные якоря, нумерация разделов", (name, build) => {
    const empty = build(sampleCompany(0, null));
    expect(empty.version).toBe(VERSIONS[name as keyof typeof VERSIONS]);
    const ids = empty.sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
    empty.sections.forEach((s, i) => expect(s.heading.startsWith(`${i + 1}. `), s.heading).toBe(true));
    for (const s of empty.sections) expect(s.paragraphs.length, s.id).toBeGreaterThan(0);
  });

  it("строка редакции — дата и номер из версии самого документа", () => {
    expect(legal.view.edition("2026-12-25-r1")).toBe("Редакция от 25 декабря 2026 · № 2026-12-25-r1");
  });

  it("действующие тексты в ru.legal собраны по реквизитам организации", () => {
    expect(legal.offer).toEqual(publicOffer(company));
    expect(legal.privacy).toEqual(privacyPolicy(company));
    expect(legal.offer.title).toBe("Публичная оферта");
    expect(legal.privacy.title).toBe("Политика конфиденциальности");
  });
});

describe("оферта и политика правдивы при любом наборе реквизитов", () => {
  // 4096 наборов реквизитов × 3 вида партнёра × 2 документа: на полном прогоне под нагрузкой 5 с по умолчанию не хватает.
  it("без заглушек, пустых «БИН», «null» и следов пропущенных частей; у платёжной организации нет слов о банке", { timeout: 30_000 }, () => {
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

  it("вход и личные данные — как в продукте (ADR-018): после входа — согласие и имя, ФИО и ИИН — перед офертой сделки", () => {
    for (const text of offers) {
      expect(text).toMatch(/После первого входа пользователь даёт согласие на обработку персональных данных и указывает имя\./u);
      expect(text).toMatch(/Фамилию, имя, отчество и ИИН покупатель указывает перед офертой сделки/u);
      expect(text).toContain("подтверждает адрес электронной почты, а для выплаты указывает IBAN");
      expect(text).toContain("Адрес электронной почты покупатель добавляет по желанию.");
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

  it("деньги недоступны мастеру до двух подписей акта или раздела суммы; ссылка на пункт 8.4 верна", () => {
    for (const text of offers) {
      expect(text).toContain("недоступны мастеру, пока обе стороны не подпишут акт приёмки или оператор площадки не разделит сумму по спору (пункт 8.4).");
      expect(text).toMatch(/^8\.4\. Оператор принимает одно из решений: .*разделить сумму/mu);
      expect(text).toContain("Если оператор разделил сумму, акт приёмки для выплаты не нужен.");
    }
  });

  it("начало работ — отметка мастера: до неё покупатель отменяет сделку с полным возвратом; ссылка на пункт 4.3 верна", () => {
    for (const text of offers) {
      expect(text).toMatch(/^4\.3\. .*Начало работ — отметка мастера «Начать работу» на площадке\. Площадка записывает дату и время отметки в историю сделки и уведомляет покупателя\.$/mu);
      expect(text).toContain("После оплаты и до отметки мастера о начале работ (пункт 4.3) покупатель может отменить сделку: платёжный партнёр возвращает ему всю оплаченную сумму.");
    }
  });

  it("спор можно открыть, пока акт не подписали обе стороны", () => {
    for (const text of offers) {
      expect(text).toContain("Когда акт подписали обе стороны, сделка принята");
      expect(text).toContain("с момента оплаты и до тех пор, пока акт приёмки не подписали обе стороны. Если акт подписала только одна сторона, спор ещё можно открыть.");
    }
  });

  it("цена вносится до начала работ; гарантия оплаты и клиента — не гарантия на мебель", () => {
    for (const text of offers) {
      expect(text).toContain("Покупатель вносит всю цену до начала работ; мастер получает деньги после приёмки.");
      expect(text).toContain("Гарантия оплаты и клиента — платная услуга ТОО мастеру; это не гарантия на мебель, которую мастер даёт покупателю по оферте сделки.");
    }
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

  it("постоянное хранилище браузера — отметка о скрытой подсказке установки (features/pwa/install-offer.ts)", () => {
    const cookies = privacyPolicy(sampleCompany(0, null)).sections.find((s) => s.id === "cookies")!;
    expect(cookies.paragraphs.join("\n")).toMatch(/В постоянном хранилище браузера площадка запоминает только одно: что вы скрыли подсказку об установке приложения/u);
  });

  it("перечень данных и передача — те же, что в согласии на обработку ПДн (спека 5.3: без противоречий)", () => {
    for (const kind of KINDS) {
      const c = sampleCompany(ALL_FILLED, kind);
      const sections = privacyPolicy(c).sections;
      const consent = consentDocuments(c).PD_PROCESSING.sections;
      const data = sections.find((s) => s.id === "data")!.paragraphs.map((p) => p.replace(/^\d+\.\d+\. /u, ""));
      expect(consent[3]!.body).toBe(data.join(" "));
      for (const word of ["адрес электронной почты", "Instagram", "город", "координаты места сдачи работы, если устройство их передало", "push-уведомления", "журнал входов"]) {
        expect(consent[3]!.body).toContain(word);
      }
      const transfer = sections.find((s) => s.id === "transfer")!.paragraphs.map((p) => p.replace(/^\d+\.\d+\. /u, ""));
      expect(transfer).toContain(consent[4]!.body);
    }
  });

  it("чьи данные: покупатели, мастера и представитель товарищества", () => {
    expect(policy).toContain("Мы обрабатываем данные покупателей и мастеров. Если мастер — товарищество, мы также обрабатываем данные его представителя");
  });

  it("черновик заявки — в учётной записи, несохранённый ввод — только в браузере; ссылки на разделы 7 и 13 верны", () => {
    expect(policy).toMatch(/^7\. Сроки хранения$/mu);
    expect(policy).toMatch(/^13\. Cookie и хранилище браузера$/mu);
    expect(policy).toMatch(/^7\.3\. Черновик заявки хранится на площадке: .*до 12 месяцев с последней активности\. Черновик можно удалить самому\. .*есть только в вашем браузере \(раздел 13\)\. Фото и файлы загружаются на площадку сразу, .* площадка удаляет\.$/mu);
    expect(policy).toContain("Сохранённый черновик заявки при этом остаётся в вашей учётной записи (раздел 7).");
  });

  it("журнал кодов и расписка объяснены: код не хранится открыто, расписка — документ для платёжного партнёра", () => {
    expect(policy).toContain("Сам код в открытом виде не хранится: он действует 5 минут, и войти по нему повторно нельзя.");
    expect(policy).toContain("Расписка — документ для платёжного партнёра: сколько выплатить по сделке и кому.");
  });

  it("передача партнёру: покупатель даёт согласие до оплаты, мастер — до подписания оферты; цель — в самом согласии", () => {
    const transfer = privacyPolicy(sampleCompany(0, null)).sections.find((s) => s.id === "transfer")!.paragraphs.at(-1)!;
    expect(transfer).toMatch(/отдельно по каждой сделке\. Покупатель даёт его до оплаты; .* Мастер даёт его до подписания оферты сделки; .*IBAN для выплаты\. Цель и получатель названы в тексте этого согласия\.$/u);
  });

  it("кто отменяет сделку и куда возражать — почта организации", () => {
    const c = { ...sampleCompany(0, null), email: "objections@example.kz" };
    const automated = privacyPolicy(c).sections.find((s) => s.id === "automated")!.paragraphs;
    expect(automated.at(-1)).toContain("До начала работ сделку отменяют сами стороны по правилам публичной оферты. Оператор прекращает сделку только решением по спору.");
    expect(automated.at(-1)).toContain("напишите по адресу objections@example.kz.");
  });

  it("сдача работы: расстояние — только если устройство передало место сдачи (координаты необязательны)", () => {
    expect(joined(publicOffer(sampleCompany(0, null)))).toContain("Если устройство передало место сдачи, площадка отмечает расстояние от него до адреса объекта.");
  });

  it("заполненные реквизиты: обработчики и уполномоченный орган названы", () => {
    const full = joined(privacyPolicy(sampleCompany(ALL_FILLED, "bank")));
    for (const name of ["ТОО «Подпись»", "ТОО «СМС»", "ТОО «Хостинг»", "Образцова А. Б.", "Комитет по защите персональных данных МЦРИАП РК."]) expect(full).toContain(name);
  });
});
