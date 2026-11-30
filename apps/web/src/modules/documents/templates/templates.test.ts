import { describe, expect, it } from "vitest";
import { assertNoPlaceholders } from "@/i18n/placeholders";
import { plainText as rawText, type PdfSpec } from "../pdf/spec";
import { acceptanceActSpec, gpsLine } from "./acceptance-act";
import { contractSpec } from "./contract";
import { moneyStatementSpec } from "./money-statement";
import { releaseReceiptSpec } from "./release-receipt";
import { signatureSheetSpec } from "./signature-sheet";
import { subjectDetails } from "./subject";
import type { AcceptanceActData, ContractData, DealMoney, MoneyStatementData, ReleaseReceiptData, SignatureSheetData } from "./types";

// Суммы форматируются с неразрывными пробелами; в ожиданиях — обычные.
const plainText = (spec: PdfSpec) => rawText(spec).replace(/[  ]/g, " ");

/** X = 1 000 000 ₸ (ADR-015): защиты нет, итого 1 000 000, гарантия 60 000, выплата 940 000, доход 60 000. */
const MONEY: DealMoney = {
  priceTiyn: 100_000_000n,
  protectionTiyn: 0n,
  buyerTotalTiyn: 100_000_000n,
  guaranteeTiyn: 6_000_000n,
  payoutTiyn: 94_000_000n,
  platformIncomeTiyn: 6_000_000n,
};

const contract = (over: Partial<ContractData> = {}): ContractData => ({
  number: "Д-0014/2026",
  version: 1,
  issuedAt: new Date("2026-11-05T06:00:00Z"),
  city: "Астана",
  client: { fullName: "Сапарова Айгерим Болатовна", iin: "900101300123" },
  executor: { legalForm: "TOO", legalName: "ТОО «Ағаш Шебер»", binIin: "210140012345", signerFullName: "Тулегенов Бауыржан Серикович" },
  subject: { title: "Кухня угловая", details: ["Ширина: 320 см"], address: "ул. Кенесары, 40, кв. 12" },
  money: MONEY,
  durationDays: 30,
  warrantyMonths: 12,
  provider: "MANUAL",
  ...over,
});

const act = (over: Partial<AcceptanceActData> = {}): AcceptanceActData => ({
  number: "А-0014",
  version: 1,
  issuedAt: new Date("2026-11-20T06:00:00Z"),
  city: "Астана",
  contractNumber: "Д-0014/2026",
  dealTitle: "Кухня угловая",
  clientName: "Сапарова Айгерим Болатовна",
  executorName: "ТОО «Ағаш Шебер»",
  money: MONEY,
  readyAt: new Date("2026-11-19T10:00:00Z"),
  photos: [{ image: null, sha256: "ab".repeat(32) }],
  gps: { distanceM: 120, withinRadius: true, radiusM: 500, accuracyM: 15 },
  executorHandSigns: false,
  ...over,
});

const statement = (over: Partial<MoneyStatementData> = {}): MoneyStatementData => ({
  number: "В-0014",
  version: 2,
  issuedAt: new Date("2026-11-21T06:00:00Z"),
  contractNumber: "Д-0014/2026",
  dealTitle: "Кухня угловая",
  money: MONEY,
  entries: [
    { type: "HOLD", status: "SUCCEEDED", amountTiyn: 100_000_000n, at: new Date("2026-11-06T06:00:00Z"), operationRef: "П-17" },
    { type: "SPLIT_MASTER", status: "PENDING", amountTiyn: 94_000_000n, at: new Date("2026-11-21T05:00:00Z"), operationRef: null },
  ],
  bankBalanceTiyn: 100_000_000n,
  ...over,
});

const receipt = (over: Partial<ReleaseReceiptData> = {}): ReleaseReceiptData => ({
  number: "Р-0014",
  version: 1,
  issuedAt: new Date("2026-11-21T06:00:00Z"),
  city: "Астана",
  contractNumber: "Д-0014/2026",
  actNumber: "А-0014",
  actSha256: "cd".repeat(32),
  client: { fullName: "Сапарова Айгерим Болатовна", iin: "900101300123" },
  executor: { legalForm: "IP", legalName: "ИП Нурланов", binIin: "880101300111", signerFullName: null, iban: "KZ86125KZT5004100100" },
  money: MONEY,
  release: { masterTiyn: 96_000_000n, platformTiyn: 6_000_000n, refundTiyn: 0n },
  ...over,
});

const SHA = "ef".repeat(32);
const sheet = (over: Partial<SignatureSheetData> = {}): SignatureSheetData => ({
  documentTitle: "Оферта № Д-0014/2026, версия 1",
  sha256: SHA,
  issuedAt: new Date("2026-11-06T06:00:00Z"),
  parties: [
    {
      party: "CLIENT",
      role: "Покупатель",
      name: "Сапарова Айгерим",
      hand: { image: null, typedName: "Сапарова Айгерим", signedAt: new Date("2026-11-06T05:00:00Z"), documentSha256: SHA },
      ecp: { method: "EGOV_QR", signedAt: new Date("2026-11-06T05:01:00Z"), signedSha256: SHA, certSubject: "САПАРОВА АЙГЕРИМ", certSerial: "4F01", certIinLast4: "0123" },
    },
    { party: "EXECUTOR", role: "Мастер", name: "ИП Нурланов", hand: null, ecp: null },
  ],
  ...over,
});

const FORBIDDEN_FOR_PARTIES = /эскроу|комисси/i;

describe("оферта", () => {
  it("раскрывает стороны с ИИН/БИН и показывает деньги сделки терминами ТЗ", () => {
    const text = plainText(contractSpec(contract()));
    expect(text).toContain("Сапарова Айгерим Болатовна, ИИН 900101300123");
    expect(text).toContain("ТОО «Ағаш Шебер», БИН 210140012345, в лице директора Тулегенов Бауыржан Серикович");
    expect(text).toContain("1 000 000 ₸");
    expect(text).not.toContain("Защита сделки");
    expect(text).toContain("Итого к оплате Покупателем (без доплат сверх цены)");
    expect(text).toContain("Гарантия оплаты и клиента (6%)");
    expect(text).toContain("60 000 ₸");
    expect(text).toContain("К выплате Мастеру");
    expect(text).toContain("940 000 ₸");
    expect(text).not.toMatch(/комисси/i);
  });

  it("порядок денег: эскроу-счёт банка, платформа деньги не принимает; отмена до начала работ — полный возврат; спор", () => {
    const text = plainText(contractSpec(contract()));
    expect(text).toContain("резервируются на эскроу-счёте банка");
    expect(text).toContain("не принимает и не хранит денежные средства");
    expect(text).toMatch(/до начала работ Покупатель может отменить сделку: банк возвращает Покупателю всю оплаченную сумму/);
    expect(text).toMatch(/выплата заморожена/);
    expect(text).toMatch(/«Создана» → «Оплачена, деньги под защитой банка» → «В работе» → «Готово к приёмке» → «Принята» → «Выплачено»/);
    expect(text).toContain("12 месяцев");
  });

  it("в колонтитуле — номер, версия и редакция шаблона; договор сделки стенда (мок) совпадает с боевым — без «Тестовая сделка»", () => {
    const real = contractSpec(contract());
    expect(real.footer).toBe("Договор № Д-0014/2026, версия 1 · ред. 2026-11-30, ТЗ MVP v1.0");
    expect(plainText(real)).not.toMatch(/тестов/i);
    expect(plainText(contractSpec(contract({ provider: "MOCK" })))).toBe(plainText(real));
  });

  it("ИП и самозанятый — ИИН; покупатель без ИИН — только ФИО", () => {
    const ip = plainText(contractSpec(contract({ executor: { legalForm: "IP", legalName: "ИП Нурланов", binIin: "880101300111", signerFullName: null }, client: { fullName: "Иванов Иван", iin: null } })));
    expect(ip).toContain("ИП Нурланов (индивидуальный предприниматель), ИИН 880101300111");
    expect(ip).toContain("Иванов Иван, далее — «Покупатель»");
  });
});

describe("акт приёмки (макет стр. 18)", () => {
  it("работа, сумма, дата сдачи, фото с хэшем; реквизиты сторон не раскрываются", () => {
    const text = plainText(acceptanceActSpec(act()));
    expect(text).toContain("Кухня угловая");
    expect(text).toContain("1 000 000 ₸");
    expect(text).toContain("940 000 ₸");
    expect(text).toContain("Фото 1 (файл недоступен) · SHA-256 abababababababab");
    expect(text).toContain("Д-0014/2026");
    expect(text).not.toContain("210140012345");
    expect(text).not.toContain("900101300123");
    expect(text).not.toMatch(/комисси/i);
  });

  it("GPS: в радиусе, вне радиуса — предупреждение, без геолокации", () => {
    expect(gpsLine({ distanceM: 120, withinRadius: true, radiusM: 500, accuracyM: 15 })).toBe("Отметка геолокации сдачи: 120 м до адреса заказа, точность ±15 м — в радиусе 500 м.");
    expect(gpsLine({ distanceM: 1800, withinRadius: false, radiusM: 500, accuracyM: null })).toBe("Отметка геолокации сдачи: 1800 м до адреса заказа — вне радиуса 500 м — предупреждение.");
    expect(gpsLine(null)).toBe("Геолокация при сдаче не передана.");
  });

  it("собственноручная подпись мастера на акте — только при флаге", () => {
    const sigs = (d: AcceptanceActData) => acceptanceActSpec(d).blocks.find((b) => b.kind === "signatures");
    expect(JSON.stringify(sigs(act()))).toContain("\"caption\":\"ЭЦП — в листе подписей\"");
    expect(JSON.stringify(sigs(act({ executorHandSigns: true })))).not.toContain("\"caption\":\"ЭЦП — в листе подписей\"");
  });
});

describe("выписка по деньгам", () => {
  it("таймлайн операций журнала с суммами, статусом и номером; остаток в банке", () => {
    const text = plainText(moneyStatementSpec(statement()));
    expect(text).toContain("Деньги покупателя зарезервированы в банке");
    expect(text).toContain("1 000 000 ₸");
    expect(text).toContain("проведено, № П-17");
    expect(text).toContain("Выплачено мастеру");
    expect(text).toContain("ожидает подтверждения банка");
    expect(text).toContain("Остаток денег сделки в банке по проведённым операциям: 1 000 000 ₸.");
  });

  it("покупатель и мастер видят выписку: без «эскроу» и «комиссии»; пустой журнал — честная строка", () => {
    expect(plainText(moneyStatementSpec(statement()))).not.toMatch(FORBIDDEN_FOR_PARTIES);
    expect(plainText(moneyStatementSpec(statement({ entries: [] })))).toContain("Операций с деньгами пока не было.");
  });

  it("акт и выписка сделки стенда совпадают с боевыми: пунктов и пометок «тестовая» нет", () => {
    expect(plainText(acceptanceActSpec(act()))).not.toMatch(/тестов/i);
    expect(plainText(moneyStatementSpec(statement()))).not.toMatch(/тестов/i);
  });
});

describe("расписка на раскрытие (manual)", () => {
  it("без крупных пометок; отдельной строкой — что это форма платформы, а не банка", () => {
    const spec = releaseReceiptSpec(receipt());
    expect(spec.blocks.filter((b) => b.kind === "notice")).toEqual([]);
    expect(spec.blocks[0]?.kind).toBe("title");
    expect(plainText(spec)).toContain("Расписка составлена по форме платформы «Сенім» и не является формой банка.");
  });

  it("суммы раскрытия, IBAN мастера и основание — акт с хэшем", () => {
    const text = plainText(releaseReceiptSpec(receipt()));
    expect(text).toContain("960 000 ₸");
    expect(text).toContain("60 000 ₸");
    expect(text).toContain("KZ86125KZT5004100100");
    expect(text).toContain(`акт приёмки № А-0014 к договору № Д-0014/2026 (SHA-256 подписанного файла: ${"cd".repeat(32)})`);
    expect(text).not.toContain("Возврат Покупателю");
    expect(plainText(releaseReceiptSpec(receipt({ release: { masterTiyn: 48_000_000n, platformTiyn: 3_000_000n, refundTiyn: 51_000_000n }, actNumber: null })))).toContain("Возврат Покупателю (депоненту)");
  });
});

describe("лист подписей", () => {
  it("подписанный хэш, напечатанное имя, ЭЦП с маской ИИН; кто не подписал — «нет»", () => {
    const text = plainText(signatureSheetSpec(sheet()));
    expect(text).toContain(SHA);
    expect(text).toContain("Собственноручная подпись (напечатанное имя): Сапарова Айгерим");
    expect(text).toContain("сертификат № 4F01, владелец САПАРОВА АЙГЕРИМ, ИИН •••• 0123");
    expect(text).toContain("хэш совпадает с хэшем документа");
    expect(text).toContain("Собственноручная подпись: нет.");
    expect(text).toContain("ЭЦП: нет.");
    expect(text).not.toContain("900101300123");
  });
});

describe("параметры заказа из заявки", () => {
  it("переводит ключи каталога в названия и пропускает пустое", () => {
    expect(
      subjectDetails({
        furnitureType: "Кухня",
        style: "modern",
        details: { widthCm: 320, depthCm: 60, facade: "mdf_enamel", unknown: ["countertop"], color: "белый" },
        wishes: "  ",
      }),
    ).toEqual(["Тип мебели: Кухня", "Стиль: Современный", "Размеры: ширина 320 см, глубина 60 см", "Фасады: МДФ эмаль", "Цвет: белый"]);
  });

  it("неожиданный JSON не ломает оферту", () => {
    expect(subjectDetails({ furnitureType: null, style: null, details: { widthCm: "много" }, wishes: "Без ручек" })).toEqual(["Пожелания: Без ручек"]);
    expect(subjectDetails({ furnitureType: null, style: null, details: null, wishes: "" })).toEqual([]);
  });
});

describe("тексты PDF без заглушек и пометок (чек-лист банка, п. 3 и п. 7)", () => {
  /** Строки документа: заголовок, колонтитул, абзацы, ячейки, подписи. */
  const lines = (spec: PdfSpec) => rawText(spec).split("\n");

  it("оферта, акт, выписка, расписка, лист подписей на образцовых данных", () => {
    const specs = [
      contractSpec(contract()),
      contractSpec(contract({ executor: { legalForm: "IP", legalName: "ИП Нурланов", binIin: "880101300111", signerFullName: null }, client: { fullName: "Иванов Иван", iin: null } })),
      acceptanceActSpec(act()),
      acceptanceActSpec(act({ photos: [], gps: null })),
      moneyStatementSpec(statement()),
      moneyStatementSpec(statement({ contractNumber: null, entries: [] })),
      releaseReceiptSpec(receipt()),
      releaseReceiptSpec(receipt({ actNumber: null, release: { masterTiyn: 48_000_000n, platformTiyn: 3_000_000n, refundTiyn: 51_000_000n } })),
      signatureSheetSpec(sheet()),
    ];
    assertNoPlaceholders(specs.flatMap(lines));
  });

  it("исключение — пометка мока в листе подписей (Ruling P5-5: мок в prod запрещён, документ с ним не выглядит действительным)", () => {
    const [client] = sheet().parties;
    const mock = lines(signatureSheetSpec(sheet({ parties: [{ ...client!, ecp: { ...client!.ecp!, method: "MOCK" } }] })));
    expect(() => assertNoPlaceholders(mock)).toThrow(/тестовая подпись без юридической силы/);
    assertNoPlaceholders(mock, [/^ЭЦП \(тестовая подпись без юридической силы\)/u]);
  });
});
