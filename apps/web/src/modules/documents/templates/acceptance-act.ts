import { company, type Company } from "@/config/company";
import { dealMoneyWords } from "@/i18n/ru/company-words";
import type { Block, PdfSpec } from "../pdf/spec";
import { TEMPLATE_EDITION, date, dateTime, money } from "./common";
import { moneyTable } from "./contract";
import type { AcceptanceActData } from "./types";

/*
 * Акт приёмки по макету стр. 18 (ТЗ п. 7): работа, сумма, дата сдачи, фото сдачи и GPS-отметка, подписи.
 * Редакция шаблона — в колонтитуле. Реквизиты сторон (ИИН/БИН) раскрываются
 * только в оферте: в акте стороны названы по имени и через номер оферты. Где лежат деньги — по виду платёжного партнёра
 * (`dealMoneyWords`).
 */

/** «в радиусе 500 м» / «вне радиуса — предупреждение»; без геолокации — «не передана», без точки у адреса — «есть, сравнить не с чем». */
export function gpsLine(gps: AcceptanceActData["gps"]): string {
  if (!gps) return "Геолокация при сдаче не передана.";
  if (gps.distanceM === null || gps.withinRadius === null) return "Отметка геолокации сдачи есть; расстояние не определено: у адреса заказа нет точки на карте.";
  const accuracy = gps.accuracyM !== null ? `, точность ±${gps.accuracyM} м` : "";
  const verdict = gps.withinRadius ? `в радиусе ${gps.radiusM} м` : `вне радиуса ${gps.radiusM} м — предупреждение`;
  return `Отметка геолокации сдачи: ${gps.distanceM} м до адреса заказа${accuracy} — ${verdict}.`;
}

function photosBlock(d: AcceptanceActData): Block[] {
  if (d.photos.length === 0) return [{ kind: "paragraph", text: "Фото сдачи не приложены." }];
  return [
    { kind: "paragraph", text: `Фото результата, приложенные Мастером при сдаче (${d.photos.length}). Под каждым фото — хэш SHA-256 файла: он связывает акт с исходными фотографиями.` },
    {
      kind: "photos",
      items: d.photos.map((p, i) => ({ image: p.image, caption: `Фото ${i + 1}${p.image ? "" : " (файл недоступен)"} · SHA-256 ${p.sha256.slice(0, 16)}…` })),
    },
  ];
}

export function acceptanceActSpec(d: AcceptanceActData, c: Company = company): PdfSpec {
  return {
    title: `Акт приёмки № ${d.number}`,
    issuedAt: d.issuedAt,
    footer: `Акт № ${d.number}, версия ${d.version}, к договору № ${d.contractNumber} · ${TEMPLATE_EDITION}`,
    blocks: [
      { kind: "title", text: `АКТ ПРИЁМКИ ВЫПОЛНЕННЫХ РАБОТ № ${d.number}` },
      { kind: "subtitle", text: `к оферте (договору сделки) № ${d.contractNumber} · г. ${d.city} · ${date(d.issuedAt)}` },
      {
        kind: "paragraph",
        text: `${d.clientName}, далее — «Покупатель», и ${d.executorName}, далее — «Мастер», Стороны договора № ${d.contractNumber}, составили настоящий акт о следующем.`,
      },
      {
        kind: "table",
        columns: [
          { header: "Показатель", width: 0.35 },
          { header: "Значение", width: 0.65 },
        ],
        rows: [
          ["Работа", d.dealTitle],
          ["Сумма заказа", money(d.money.priceTiyn)],
          ["Дата сдачи", dateTime(d.readyAt)],
          ["GPS-отметка", gpsLine(d.gps)],
        ],
      },
      { kind: "paragraph", text: `1. Мастер сдал, а Покупатель принял результат работ «${d.dealTitle}» по договору № ${d.contractNumber}.` },
      { kind: "paragraph", text: `2. Подписывая акт, Покупатель подтверждает, что результат соответствует договору, и даёт распоряжение о выплате денег, зарезервированных ${dealMoneyWords(c).where}:` },
      moneyTable(d.money),
      { kind: "paragraph", text: `3. После подписания акта Мастер получает ${money(d.money.payoutTiyn)} одним платежом; гарантийный срок по разделу 5 договора исчисляется с даты подписания акта.` },
      { kind: "heading", text: "Фото сдачи" },
      ...photosBlock(d),
      { kind: "heading", text: "Подписи Сторон" },
      {
        kind: "signatures",
        parties: [
          { role: "Покупатель", name: d.clientName, caption: "Собственноручная подпись и ЭЦП — в листе подписей" },
          { role: "Мастер", name: d.executorName, caption: d.executorHandSigns ? "Собственноручная подпись и ЭЦП — в листе подписей" : "ЭЦП — в листе подписей" },
        ],
      },
    ],
  };
}
