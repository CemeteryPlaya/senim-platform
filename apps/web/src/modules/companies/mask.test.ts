import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { MASK, maskContacts, maskIdentity, maskNameWords, maskPublicText, type ExecutorNameSource } from "./mask";

const masked = (text: string) => maskContacts(text).text;

describe("maskContacts: телефоны", () => {
  it.each([
    ["+7 700 123 45 67", "Звоните: +7 700 123 45 67"],
    ["+77001234567", "мой номер +77001234567"],
    ["87001234567", "87001234567"],
    ["8 (700) 123-45-67", "Номер 8 (700) 123-45-67, звоните"],
    ["+7 (701) 123-45-67", "+7 (701) 123-45-67"],
    ["8-700-123-45-67", "тел. 8-700-123-45-67"],
    ["8 700 123 4567", "8 700 123 4567"],
    ["8700 123 45 67", "8700 123 45 67"],
    ["7 700 123 45 67", "7 700 123 45 67"],
    ["700 123 45 67", "мобильный 700 123 45 67"],
    ["8.700.123.45.67", "8.700.123.45.67"],
    ["8 7 0 0 1 2 3 4 5 6 7", "8 7 0 0 1 2 3 4 5 6 7"],
    ["+7 700 000 01 01", "демо +7 700 000 01 01"],
    ["8 700 123-45-67", "8 700 123-45-67"],
    ["+998 90 123 45 67", "узбекский +998 90 123 45 67"],
    ["8 (7172) 12-34-56", "городской 8 (7172) 12-34-56"],
  ])("скрывает %s", (phone, text) => {
    const result = maskContacts(text);
    expect(result.masked).toBe(true);
    expect(result.text).not.toContain(phone);
    expect(result.text).toContain(MASK);
    expect(result.text.replace(MASK, "")).not.toMatch(/\d{2}/);
  });

  it("оставляет текст вокруг номера", () => {
    expect(masked("Звоните: +7 700 123 45 67, жду")).toBe(`Звоните: ${MASK}, жду`);
  });

  it("скрывает два номера подряд", () => {
    expect(masked("87001234567 и 87011234567")).toBe(`${MASK} и ${MASK}`);
  });

  it("находит номер после года и цены", () => {
    expect(masked("в 2026 8 700 123 45 67")).toBe(`в 2026 ${MASK}`);
    expect(masked("цена 350 000 87001234567")).toBe(`цена 350 000 ${MASK}`);
  });

  it("скрывает ИИН/БИН из 12 цифр подряд", () => {
    expect(masked("мой БИН 210140012345")).toBe(`мой БИН ${MASK}`);
  });

  it.each([
    "восемь семьсот один двести тридцать четыре пятьдесят шесть семьдесят восемь",
    "Восемь семь ноль ноль один два три четыре пять шесть семь",
    "8 семьсот 123 45 67",
    "плюс семь семьсот ноль ноль ноль ноль один ноль один",
    "восемь-семьсот-сто двадцать три-сорок пять-шестьдесят семь",
  ])("скрывает номер словами: %s", (text) => {
    const result = maskContacts(`Мой номер: ${text}. Жду звонка`);
    expect(result.masked).toBe(true);
    expect(result.text).toBe(`Мой номер: ${MASK}. Жду звонка`);
  });
});

describe("maskContacts: e-mail, ссылки, ники", () => {
  it.each([
    ["ivan.petrov@gmail.com", "Пишите на ivan.petrov@gmail.com"],
    ["mebel_astana+zakaz@mail.kz", "mebel_astana+zakaz@mail.kz"],
    ["ivan собака gmail точка com", "почта ivan собака gmail точка com"],
    ["ivan (at) mail (dot) ru", "ivan (at) mail (dot) ru"],
    ["ivan at gmail dot com", "ivan at gmail dot com"],
    ["https://wa.me/77001234567", "ссылка https://wa.me/77001234567"],
    ["http://example.com/page?a=1", "http://example.com/page?a=1"],
    ["www.mebel-astana.kz", "сайт www.mebel-astana.kz"],
    ["t.me/mebel_astana", "t.me/mebel_astana"],
    ["instagram.com/agash.sheber", "instagram.com/agash.sheber"],
    ["mebel.kz", "наш сайт mebel.kz"],
    ["мебель.рф", "мебель.рф"],
    ["@mebel_astana", "мой ник @mebel_astana"],
  ])("скрывает %s", (contact, text) => {
    const result = maskContacts(text);
    expect(result.masked).toBe(true);
    expect(result.text).not.toContain(contact);
    expect(result.text).toContain(MASK);
  });

  it("не оставляет хвост ссылки и сохраняет точку в конце предложения", () => {
    expect(masked("Смотрите https://site.kz/portfolio.")).toBe(`Смотрите ${MASK}.`);
  });
});

describe("maskContacts: мессенджеры", () => {
  it.each([
    "WhatsApp",
    "whatsapp",
    "вотсап",
    "ватсап",
    "Ватсапе",
    "вацап",
    "ватс ап",
    "Telegram",
    "телеграм",
    "телеграме",
    "телеге",
    "Instagram",
    "инстаграм",
    "инсте",
    "Viber",
    "вайбер",
    "вайбере",
    "Skype",
    "скайп",
    "вконтакте",
    "VK",
    "фейсбук",
    "tiktok",
    "тикток",
  ])("скрывает упоминание «%s»", (word) => {
    const result = maskContacts(`Напишите мне в ${word}, там удобнее`);
    expect(result.masked).toBe(true);
    expect(result.text).toBe(`Напишите мне в ${MASK}, там удобнее`);
  });

  it("скрывает ник без @ сразу после мессенджера", () => {
    expect(masked("мой инст mebel_astana, заходите")).toBe(`мой ${MASK}, заходите`);
    expect(masked("Telegram: mebel.astana")).toBe(MASK);
    expect(masked("В телеграме удобнее")).toBe(`В ${MASK} удобнее`);
  });

  it("склеивает соседние скрытые фрагменты в один", () => {
    expect(masked("WhatsApp: +7 700 123 45 67")).toBe(MASK);
    expect(masked("Telegram @mebel_astana")).toBe(MASK);
  });
});

describe("maskContacts: ложные срабатывания", () => {
  it.each([
    "Предварительная цена 1 350 000 ₸",
    "Цена 1350000 тг, срок 18–25 дней",
    "Бюджет 700 000-1 000 000",
    "Бюджет 70000-800000",
    "Вилка 900000 - 1000000",
    "Бюджет 700 000 – 1 000 000 тенге",
    "Бюджет от 7 000 000 – 9 000 000",
    "Стоимость 12 500 000 000 ₸",
    "С профилем Gola — это плюс 40 000 ₸. Образцы покажу на замере.",
    "Кухня 3200 мм, высота 2400 мм, глубина 600",
    "Размер 2400×600×720",
    "Размеры 2400 х 600 х 720 мм",
    "Ширина 2,4 м, высота 2.7 м",
    "Столешница компакт-плита 12 мм",
    "Замер 12.10.2026 с 10:00 до 13:00",
    "С 7.08.2026 - 9.08.2026 меня не будет",
    "Срок 2026-10-12 — 2026-11-01",
    "Приеду на замер послезавтра в 11:00, возьму образцы реек.",
    "Сможете приехать на замер в субботу с 10 до 13?",
    "Аванс перевела на Kaspi, отметила в сделке.",
    "Договор №14, заявка №19, сделка №1234567890",
    "Гарантия 24 месяца, 5 лет опыта, 600+ проектов",
    "Сделаю за двадцать пять дней, два-три замера",
    "Ящики 400 500 600 мм",
    "Фурнитура Blum, Hettich; т.е. без ручек и т.д.",
    "Сигнал о готовности придёт в уведомлениях",
    "Получите 2 шт. по 15 000 ₸ и 3 шт. по 12 000 ₸",
    "Итого: 90 000 120 000 150 000",
    "Давайте здесь, в чате платформы.",
    "e-mail не нужен, всё в чате",
  ])("не трогает: %s", (text) => {
    expect(maskContacts(text)).toEqual({ text, masked: false });
  });
});

describe("maskContacts: обходы маски", () => {
  it.each([
    ["невидимые символы между цифрами", "8​700⁠123­45﻿67"],
    ["арабско-индийские цифры", "٨٧٠٠١٢٣٤٥٦٧"],
    ["деванагари", "८७००१२३४५६७"],
    ["математические цифры", "𝟖𝟕𝟎𝟎𝟏𝟐𝟑𝟒𝟓𝟔𝟕"],
    ["эмодзи-цифры", "8️⃣7️⃣0️⃣0️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣"],
    ["запятые", "8,700,123,45,67"],
    ["косые черты", "8/700/123/45/67"],
    ["подчёркивания", "8_700_123_45_67"],
    ["вертикальные черты", "8|700|123|45|67"],
  ])("скрывает номер: %s", (_, phone) => {
    const result = maskContacts(`Номер ${phone} звоните`);
    expect(result).toEqual({ text: `Номер ${MASK} звоните`, masked: true });
  });

  it.each([
    "сегіз жеті жүз бір екі жүз отыз төрт елу алты жетпіс сегіз",
    "сегіз жеті нөл нөл бір екі үш төрт бес алты жеті",
    "сегіз жеті жүз он бір екі жүз отыз қырық бес алпыс жеті",
    "плюс жеті жеті жүз тоқсан бір жүз сексен жиырма жиырма тоғыз",
  ])("скрывает номер казахскими числительными: %s", (text) => {
    expect(masked(`Нөмірім: ${text}. Хабарласыңыз`)).toBe(`Нөмірім: ${MASK}. Хабарласыңыз`);
  });

  it.each([
    ["тг mebel_astana", "пишите в тг mebel_astana, отвечу"],
    ["tg: @mebel_astana", "пишите в tg: @mebel_astana, отвечу"],
    ["t . me / mebel_astana", "пишите в t . me / mebel_astana, отвечу"],
    ["ivan @ gmail . com", "пишите в ivan @ gmail . com, отвечу"],
    ["ivan (собака) gmail (точка) com", "пишите в ivan (собака) gmail (точка) com, отвечу"],
    ["ivan[at]mail[dot]kz", "пишите в ivan[at]mail[dot]kz, отвечу"],
    ["i​van@gm​ail.com", "пишите в i​van@gm​ail.com, отвечу"],
  ])("скрывает %s", (_, text) => {
    expect(masked(text)).toBe(`пишите в ${MASK}, отвечу`);
  });

  it.each(["Цена 350 000 тг, срок месяц", "Доплата 5000 тг 100 штук", "Сделаю за он бес күн", "Размер 2400/600/720 мм", "Цвет дуб, 12_000 вариантов", "Модель 3. Pro версия", "Стиль loft. Pro и минимализм"])(
    "не трогает: %s",
    (text) => {
      expect(maskContacts(text)).toEqual({ text, masked: false });
    },
  );
});

describe("maskContacts: свойства", () => {
  it("идемпотентен: повторная маска ничего не меняет", () => {
    const once = masked("Звоните +7 700 123 45 67 или пишите ivan@mail.kz, WhatsApp");
    expect(maskContacts(once)).toEqual({ text: once, masked: false });
  });

  it("пустой текст", () => {
    expect(maskContacts("")).toEqual({ text: "", masked: false });
  });
});

describe("maskIdentity", () => {
  it("скрывает наименование исполнителя без формы и кавычек", () => {
    expect(maskIdentity("Мы — ТОО «Ағаш Шебер», работаем с 2015", "ТОО «Ағаш Шебер»")).toBe(`Мы — ТОО «${MASK}», работаем с 2015`);
    expect(maskIdentity("Мастерская ағаш шебер в Астане", "ТОО «Ағаш Шебер»")).toBe(`Мастерская ${MASK} в Астане`);
  });

  it("скрывает ФИО самозанятого", () => {
    expect(maskIdentity("Меня зовут Ерлан Жумабаев", "Ерлан Жумабаев")).toBe(`Меня зовут ${MASK}`);
  });

  it("находит наименование через дефис и невидимые символы", () => {
    expect(maskIdentity("Мы — Ағаш-Шебер", "ТОО «Ағаш Шебер»")).toBe(`Мы — ${MASK}`);
    expect(maskIdentity("Мы — Ағаш​ Шебер", "ТОО «Ағаш Шебер»")).toBe(`Мы — ${MASK}`);
    expect(maskIdentity("Мы — Ағ­аш Шебер", "ТОО «Ағаш Шебер»")).toBe(`Мы — ${MASK}`);
  });

  it("не трогает текст без наименования и не ломается на коротком имени", () => {
    expect(maskIdentity("Делаю кухни", "ТОО «Ағаш Шебер»")).toBe("Делаю кухни");
    expect(maskIdentity("ИП АБ делает кухни", "ИП АБ")).toBe("ИП АБ делает кухни");
  });
});

describe("maskNameWords: ФИО владельца", () => {
  it("скрывает каждое слово ФИО от 4 букв отдельно, короткие не трогает", () => {
    expect(maskNameWords("Звоните Ерлану, фамилия Жумабаев, Ерланбеков — не я", "Ерлан Жумабаев")).toBe(
      `Звоните ${MASK}, фамилия ${MASK}, Ерланбеков — не я`,
    );
    expect(maskNameWords("Ли Ан делает кухни", "Ли Ан")).toBe("Ли Ан делает кухни");
  });

  it("невидимые символы внутри имени не помогают", () => {
    expect(maskNameWords("Я Ер​лан", "Ерлан Жумабаев")).toBe(`Я ${MASK}`);
  });
});

describe("maskContacts: обходы маски, круг 3", () => {
  /** Номер скрыт целиком: вне маски не осталось двух цифр подряд. */
  const expectPhoneMasked = (text: string) => {
    const result = maskContacts(text);
    expect(result.masked).toBe(true);
    expect(result.text.replaceAll(MASK, "")).not.toMatch(/\d\D{0,3}\d/);
  };

  it.each(["87011234567 тг", "+77011234567 м", "8 701 123 45 67 см", "87011234567%", "+7 701 123 45 67 ₸", "701 123 45 67 мм"])(
    "(а) единица после номера — не цена: %s",
    (text) => expectPhoneMasked(`Мой номер ${text}`),
  );

  it.each(["(701) 123 4567 см", "701-123-4567 мм", "701 1234567 тг", "770 112 3456 %"])(
    "(а) 10 цифр с кодом оператора и единицей — номер: %s",
    (text) => expectPhoneMasked(`Пиши ${text}`),
  );

  it.each(["8701*123*4567", "8701/123/4567", "+7 701/123/4567", "8 701/123/4567", "7012/345/678", "8701/1234/567"])(
    "номер, записанный «как размер», скрывается: %s",
    (text) => expectPhoneMasked(`Звони ${text}`),
  );

  it.each([
    ["=", "8=701=123=45=67"],
    ["*", "8*701*123*45*67"],
    ["~", "8~701~123~45~67"],
    [":", "8:701:123:45:67"],
    [";", "8;701;123;45;67"],
    ["·", "8·701·123·45·67"],
    ["кавычки", "8«701»123«45»67"],
    ["длинные пробелы", "8      701      123      45      67"],
    ["хвост как время", "8 701 123 12:34"],
    ["em-пробел", "8\u2003701\u2003123\u200345\u200367"],
    ["пустой символ Брайля", "8\u2800701\u2800123\u280045\u280067"],
  ])("(б) разделитель номера %s", (_, phone) => expectPhoneMasked(`Номер ${phone} звоните`));

  it.each([
    ["надстрочные", "⁸⁷⁰¹¹²³⁴⁵⁶⁷"],
    ["подстрочные", "₈₇₀₁₁₂₃₄₅₆₇"],
    ["обведённые", "⑧⑦⓪①①②③④⑤⑥⑦"],
    ["тёмные обведённые", "❽❼⓿❶❶❷❸❹❺❻❼"],
    ["цифры в скобках", "⑻⑺⑴⑴⑵⑶⑷⑸⑹⑺⑴"],
    ["латинская O между цифрами", "87O11234567"],
    ["кириллическая О и о", "8 7ОО 123 45 67"],
    ["строчная o", "8 7oo 123 45 67"],
    ["l и I вместо единицы", "8 70l l23 45 67"],
    ["I вместо единицы", "8 70I 123 45 67"],
  ])("(в) цифры-двойники: %s", (_, phone) => expectPhoneMasked(`Номер ${phone} звоните`));

  it.each([
    ["t.mе/mebel_astana", "t.m\u0435/mebel_astana"],
    ["wа.mе/77011234567", "w\u0430.m\u0435/77011234567"],
    ["httрs://site.kz", "htt\u0440s://site.kz"],
    ["mebel.кz", "mebel.\u043az"],
    ["ivаn@gmаil.com", "iv\u0430n@gm\u0430il.com"],
    ["whаtsapp", "wh\u0430tsapp"],
    ["telegrаm", "telegr\u0430m"],
    ["@mеbel_astana", "@m\u0435bel_astana"],
    ["t . mе / mebel", "t . m\u0435 / mebel"],
  ])("(г) кириллические двойники латиницы: %s", (_, contact) => {
    expect(masked(`пишите в ${contact}, отвечу`)).toBe(`пишите в ${MASK}, отвечу`);
  });

  it.each([
    ["@ nick", "@ mebel_astana"],
    ["ig:", "ig: mebel_astana"],
    ["IG без двоеточия", "IG mebel.astana"],
    ["max:", "max: mebel_astana"],
    ["Макс:", "Макс: mebel_astana"],
    ["max @", "max @mebel_astana"],
    ["wa:", "wa: mebel"],
    ["tg @ nick", "tg @ mebel_astana"],
    ["discord", "discord"],
  ])("(д) ники и мессенджеры: %s", (_, contact) => {
    expect(masked(`пишите в ${contact}, отвечу`)).toBe(`пишите в ${MASK}, отвечу`);
  });

  it.each([
    "eight seven zero one one two three four five six seven",
    "Eight seven hundred one one hundred twenty three forty five sixty seven",
    "plus seven seven zero one one two three four five six seven",
    "eight seven hundred eleven two hundred thirty forty five ninety nine",
    "сегіз жеті жуз бiр екі жуз отыз төрт елу алты жетпіс сегіз",
    "сегiз жетi нол нол бiр екi уш торт бес алты жетi",
  ])("(е) числительные: %s", (text) => {
    expect(masked(`Номер: ${text}. Жду`)).toBe(`Номер: ${MASK}. Жду`);
  });

  it.each([
    "Размер 900 600 2400 мм",
    "Размеры 780 900 2400 мм",
    "Размер 900*600*2400 мм",
    "Размеры 900*600*2400",
    "Шкаф 2400х600х720 без ручек",
    "Проём 900/2100, фасады 600x720",
    "Работаем 9:00-18:00, 9:00-17:00",
    "Замер в 10:30, 11:45 или 19:15",
    "Площадь 12 м², объём 3 м³",
    "ООО «Мебель» работает 5 лет",
    "Ширина max 2400 мм",
    "Сделаю max за 20 дней",
    "I have two kids and one dog",
    "Т.е. сом и карп, т.к. рыба",
    "Привет, @Иван, напишу позже",
    "Цена 1 350 000 ₸, 18–25 дней",
  ])("не трогает: %s", (text) => {
    expect(maskContacts(text)).toEqual({ text, masked: false });
  });
});

describe("maskContacts: обходы маски, круг 4", () => {
  const expectPhoneMasked = (text: string) => {
    const result = maskContacts(text);
    expect(result.masked).toBe(true);
    expect(result.text.replaceAll(MASK, "")).not.toMatch(/\d\D{0,3}\d/);
    expect(result.text).not.toMatch(/два|три|четыре|пять|шесть|семь|восемь/);
  };

  it.each([
    ["цифры и числительные", "8 701 два три четыре пять шесть семь восемь"],
    ["кириллическая З вместо 3", "8 701 2З4 56 78"],
    ["б вместо 6", "8 701 234 5б 78"],
    ["связка «и»", "8701234 и 5678"],
    ["связка «потом»", "8701234 потом 5678"],
    ["связка «+»", "8701 + 2345678"],
    ["связка «плюс»", "8701 плюс 2345678"],
    ["«остальные»", "первые цифры 8701, остальные 234 56 78"],
    ["сумма-образный префикс и связка", "8 701 и 234 56 78"],
  ])("номер по частям: %s", (_, phone) => expectPhoneMasked(`Звоните ${phone}`));

  it.each([
    ["ник перед «в инстаграм»", "ivan_mebel в инстаграм"],
    ["ник перед «insta»", "ivan.mebel insta"],
    ["ник перед «в тг»", "ivan_mebel в тг"],
    ["ник перед «телеграм»", "ivan_mebel — телеграм"],
    ["ник перед «whatsapp»", "ivanmebel в whatsapp"],
    ["t me без точки", "t me ivanmebel"],
    ["wa me без точки", "wa me 77012345678"],
  ])("скрывает %s", (_, contact) => {
    const result = maskContacts(`пишите: ${contact}, отвечу`);
    expect(result).toEqual({ text: `пишите: ${MASK}, отвечу`, masked: true });
  });

  it.each([
    "1 500 000 ₸",
    "150 тыс",
    "2400×600 мм",
    "30 дней",
    "Цена 1 500 000 ₸ и 150 тыс за доставку",
    "Шкаф 2400×600 мм, срок 30 дней",
    "Ширина 2400, высота 2700 и глубина 600",
    "Ящики 400 и 500 и 600 мм",
    "Размеры 780, 900 и 2400",
    "Бюджет 500 и 700 тыс",
    "Сделаю за 30 дней, потом ещё 10 дней",
    "Доставка 8 000 и сборка 15 000",
    "Стоимость 750 000 и ещё 120 000 за монтаж",
    "Цена 770 000 и 1200 за доставку",
    "Цена 770000 и 1200 за доставку",
    "Работаем с 9 и до 18",
    "Блок 5б и 6а, кв 12",
    "Збс, обе двери",
    "курс usd в тг",
    "let me know",
    "в 2024 году и 2025 году",
  ])("не трогает: %s", (text) => {
    expect(maskContacts(text)).toEqual({ text, masked: false });
  });

  const codes = ["700", "701", "702", "705", "707", "747", "771", "775", "777", "778"];
  const bridges = [" и ", " потом ", ", остальные ", " + ", " ", "-"];

  // Часть от 4 цифр, кончающаяся на «000», через связку не склеивается (так «770000 и 1200» — цены): такие номера
  // разрезом через связку остаются видны — осознанный компромисс против ложных срабатываний на суммах.
  const roundPart = (digits: string, cut: number) => [digits.slice(0, cut), digits.slice(cut)].some((p) => p.length >= 4 && p.endsWith("000"));

  it("свойство: казахстанский мобильный, разрезанный связкой в любом месте, скрыт целиком", () => {
    fc.assert(
      fc.property(fc.constantFrom("8", "7", "+7 "), fc.constantFrom(...codes), fc.stringMatching(/^\d{7}$/), fc.integer({ min: 1, max: 9 }), fc.constantFrom(...bridges), (prefix, code, rest, cut, bridge) => {
        const digits = `${code}${rest}`;
        fc.pre(!roundPart(`${prefix.trim()}${digits}`.replace("+", ""), cut + prefix.trim().replace("+", "").length));
        const phone = `${prefix}${digits.slice(0, cut)}${bridge}${digits.slice(cut)}`;
        const result = maskContacts(`звоните ${phone} вечером`);
        expect(result.text).toBe(`звоните ${MASK} вечером`);
      }),
    );
  });

  it("свойство: цены, размеры и сроки не маскируются", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 99_999_999 }), fc.integer({ min: 10, max: 9999 }), fc.integer({ min: 10, max: 9999 }), fc.integer({ min: 1, max: 365 }), (price, w, h, days) => {
        const text = `Цена ${price.toLocaleString("ru-RU")} ₸ и ${Math.ceil(price / 1000)} тыс, размер ${w}×${h} мм, срок ${days} дней`;
        expect(maskContacts(text).masked).toBe(false);
      }),
    );
  });
});

describe("maskPublicText: единая маска публичных текстов мастера", () => {
  const ip = (over: Partial<ExecutorNameSource> = {}): ExecutorNameSource => ({
    legalForm: "IP",
    legalName: "ИП Жумабаев Ерлан",
    signerFullName: "Жумабаев Ерлан Нурланович",
    user: { fullName: "Жумабаев Ерлан" },
    ...over,
  });

  it("имя, фамилия и падежные окончания скрываются; имя и фамилия подряд — одна маска", () => {
    expect(maskPublicText("Ерлан сделал кухню", ip()).text).toBe(`${MASK} сделал кухню`);
    expect(maskPublicText("Спасибо Ерлану и Жумабаеву!", ip()).text).toBe(`Спасибо ${MASK} и ${MASK}!`);
    expect(maskPublicText("Работал Ерлан Жумабаев сам", ip()).text).toBe(`Работал ${MASK} сам`);
  });

  it("контакты и наименование целиком проходят в том же вызове; masked отражает любое изменение", () => {
    const r = maskPublicText("Ерлан, звоните 87001234567", ip());
    expect(r).toEqual({ text: `${MASK}, звоните ${MASK}`, masked: true });
    expect(maskPublicText("Кухня из МДФ", ip())).toEqual({ text: "Кухня из МДФ", masked: false });
  });

  it("короткие слова (до 4 букв) не трогаются", () => {
    const p = ip({ legalName: "ИП Тестовый", signerFullName: "Ли Ан", user: { fullName: "Ли Ан" } });
    expect(maskPublicText("Ли Ан делает кухни", p).text).toBe("Ли Ан делает кухни");
  });

  it("ТОО без подписанта: берётся только ФИО владельца аккаунта, слова наименования целиком не режутся по словам", () => {
    const too = ip({ legalForm: "TOO", legalName: "ТОО «Ағаш Шебер»", signerFullName: null, user: { fullName: "Серик Омаров" } });
    expect(maskPublicText("Серик собрал, Ағаш Шебер молодцы, мебель хорошая", too).text).toBe(`${MASK} собрал, ${MASK} молодцы, мебель хорошая`);
    expect(maskPublicText("Шебер — слово", too).text).toBe("Шебер — слово");
  });

  it("ИП без подписанта: слова берутся из наименования без «ИП»", () => {
    expect(maskPublicText("Привет, Ерлан", ip({ signerFullName: null, user: { fullName: "Иванов" } })).text).toBe(`Привет, ${MASK}`);
  });

  it("невидимые символы внутри имени не помогают", () => {
    expect(maskPublicText("Ер​лан сделал", ip()).text).toBe(`${MASK} сделал`);
  });

  it("имя для обращения владельца скрывается так же, как ФИО", () => {
    const p = ip({ signerFullName: null, legalName: "ИП Тестовый", user: { fullName: null, displayName: "Руслан" } });
    expect(maskPublicText("Спасибо Руслану за кухню", p).text).toBe(`Спасибо ${MASK} за кухню`);
    expect(maskPublicText("Руслан сделал кухню", p)).toEqual({ text: `${MASK} сделал кухню`, masked: true });
    // Имя и фамилия подряд (ФИО и имя владельца) — одна маска.
    const both = ip({ user: { fullName: "Жумабаев Ерлан", displayName: "Ерлан" } });
    expect(maskPublicText("Работал Ерлан Жумабаев", both).text).toBe(`Работал ${MASK}`);
  });
});
