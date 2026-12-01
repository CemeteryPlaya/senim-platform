import { brand } from "@/config/brand";
import { company, type Company } from "@/config/company";
import { dealMoneyWords } from "@/i18n/ru/company-words";
import type { PdfSpec } from "../pdf/spec";
import { TEMPLATE_EDITION, date, money } from "./common";
import { clientParty, executorParty } from "./contract";
import type { ReleaseReceiptData } from "./types";

/*
 * Расписка на раскрытие денег сделки для платёжного партнёра (провайдер manual, Freedom Bank: раскрытие по расписке).
 * Слова — по виду партнёра (`dealMoneyWords`): банк или вид не указан — эскроу-счёт, депонент и бенефициар; платёжная
 * организация — перечисление со счёта платёжного партнёра, без терминов эскроу.
 * Форма платформы: у партнёра может быть своя форма расписки, поэтому в документе отдельной строкой — «не является формой
 * банка» (платёжного партнёра; без неё расписку можно принять за бланк партнёра). Формирует оператор; подписывается на бумаге или по форме партнёра.
 */

export function releaseReceiptSpec(d: ReleaseReceiptData, c: Company = company): PdfSpec {
  const w = dealMoneyWords(c);
  /** Роль стороны в эскроу: « (депонент)», « (бенефициару)» — только у банка. */
  const role = (escrowRole: string) => (w.escrow ? ` (${escrowRole})` : "");
  const basis = d.actNumber
    ? `акт приёмки № ${d.actNumber} к договору № ${d.contractNumber}${d.actSha256 ? ` (SHA-256 подписанного файла: ${d.actSha256})` : ""}`
    : `решение по спору по договору № ${d.contractNumber}`;
  const rows: string[][] = [
    [`Мастеру${role("бенефициару")}`, money(d.release.masterTiyn)],
    [`Платформе «${brand.name}» — гарантия оплаты и клиента`, money(d.release.platformTiyn)],
  ];
  if (d.release.refundTiyn > 0n) rows.push([`Возврат Покупателю${role("депоненту")}`, money(d.release.refundTiyn)]);
  const title = w.escrow ? "Расписка на раскрытие эскроу-счёта" : "Расписка на перечисление денег сделки";
  const reserved = money(d.money.buyerTotalTiyn);
  const request = w.escrow
    ? `просим банк раскрыть эскроу-счёт по договору № ${d.contractNumber} и перечислить деньги, зарезервированные по этому договору (${reserved}), так:`
    : `просим платёжного партнёра перечислить деньги, зарезервированные по договору № ${d.contractNumber} на счёте платёжного партнёра (${reserved}), так:`;
  const platformRequisites = w.escrow ? "по трёхстороннему договору с банком" : "по договору платформы с платёжным партнёром";
  return {
    title: `${title} № ${d.number}`,
    issuedAt: d.issuedAt,
    footer: `Расписка № ${d.number}, версия ${d.version} · ${TEMPLATE_EDITION}`,
    blocks: [
      { kind: "title", text: `${title.toUpperCase()} № ${d.number}` },
      { kind: "subtitle", text: `по договору № ${d.contractNumber} · г. ${d.city} · ${date(d.issuedAt)}` },
      {
        kind: "paragraph",
        text: `Мы, ${clientParty(d.client)}${role("депонент")}, и ${executorParty(d.executor)}${role("бенефициар")}, ${request}`,
      },
      {
        kind: "table",
        columns: [
          { header: "Получатель", width: 0.65 },
          { header: "Сумма", width: 0.35, align: "right" },
        ],
        rows,
      },
      { kind: "paragraph", text: d.executor.iban ? `Счёт Мастера для выплаты (IBAN): ${d.executor.iban}.` : `Счёт Мастера для выплаты — по данным ${w.holderOf}.` },
      { kind: "paragraph", text: `Реквизиты платформы — ${platformRequisites}. Основание: ${basis}.` },
      { kind: "paragraph", text: `Претензий друг к другу по сумме ${w.escrow ? "раскрытия" : "перечисления"} Стороны не имеют.` },
      { kind: "paragraph", text: `Расписка составлена по форме платформы «${brand.name}» и не является формой ${w.holderOf}.` },
      {
        kind: "signatures",
        parties: [
          { role: w.escrow ? "Депонент (Покупатель)" : "Покупатель", name: d.client.fullName, caption: "Подпись: ______________" },
          { role: w.escrow ? "Бенефициар (Мастер)" : "Мастер", name: d.executor.legalName, caption: "Подпись: ______________" },
        ],
      },
    ],
  };
}
