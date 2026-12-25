import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Документы о деньгах не возвращаются к отменённой модели «2% с покупателя, 4% с мастера». Действует ADR-015: покупатель
 * платит ровно цену по оферте X, мастер получает X − 6%. По docs/bank банк и платёжный партнёр сверяют суммы и пишут свой
 * API, поэтому старая доля или старая сумма в примере — ошибка, а не опечатка.
 */
const WEB = path.join(__dirname, "..");
const BANK = path.join(WEB, "docs", "bank");
const FILES = [
  ...readdirSync(BANK)
    .filter((name) => /\.(md|yaml)$/.test(name))
    .map((name) => path.join(BANK, name)),
  path.join(WEB, "README.md"),
  path.join(WEB, "docs", "GLOSSARY.md"),
  path.join(WEB, "..", "..", "README.md"),
];

const SHARES = /(?<![\d.,])(?:2|4|96)\s?%/;
const FORMULAS = /X\s?[+−–-]\s?(?:2|4)\b|[×*]\s?(?:1[.,]02|0[.,]96)(?!\d)|[×*]\s?(?:2|4|96)\s?\/\s?100\b/;
// Прежний пример: X = 1 500 000 ₸ и раздел по спору Y = 1 000 000 ₸, в тенге и в тиынах, и прежний потолок суммы.
// Без границ совпадают имя миграции 20261105100000_tz_v1_money_model и законные суммы вроде 1 960 000 ₸.
const SUMS = /(?<!\d)(?:1530000|1440000|960000|510000|153000000|144000000|102000000000)(?!\d)/;

/** «1 530 000» → «1530000»: разряды разделены пробелом, в том числе неразрывным. Соседние числа не склеиваются. */
const joinDigits = (line: string) => line.replace(/(?<=\d)\s(?=\d{3}(?!\d))/g, "");
const isOldModel = (line: string) => SHARES.test(line) || FORMULAS.test(line) || SUMS.test(joinDigits(line));

describe("модель денег в документах", () => {
  it("шаблон узнаёт прежние доли, формулы и суммы и не трогает нынешние", () => {
    const old = [
      "защита сделки 2%",
      "гарантия 4 %",
      "⌊Y × 96%⌋",
      "X + 2",
      "X − 4",
      "X × 1,02",
      "⌊Y×0,96⌋",
      "⌈X × 2 / 100⌉",
      "price * 96 / 100",
      "1 530 000 ₸",
      "1\u00a0440\u00a0000 ₸",
      "amountTiyn: 153000000",
      "возврат 510 000 ₸",
      "1 500 000 1 530 000",
    ];
    expect(old.filter((line) => !isOldModel(line))).toEqual([]);

    const current = [
      "X − 6%",
      "⌊X × 94%⌋",
      "1 500 000 ₸ → 1 410 000 ₸ и 90 000 ₸",
      "amountTiyn: 141000000",
      "0,2% и 94%",
      "price × 94 / 100",
      "1 960 000 ₸",
      "11 530 000 ₸",
      "21 440 000 ₸",
      "20261105100000_tz_v1_money_model",
    ];
    expect(current.filter(isOldModel)).toEqual([]);
  });

  it("в документах для банка, README и глоссарии нет прежних долей и сумм", () => {
    const offenders = FILES.flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, i) => (isOldModel(line) ? [`${path.relative(WEB, file)}:${i + 1}`] : [])),
    );
    expect(offenders).toEqual([]);
  });
});
