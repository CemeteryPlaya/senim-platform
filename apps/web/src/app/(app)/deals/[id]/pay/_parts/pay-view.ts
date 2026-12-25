import { deal as dealApp } from "@/i18n/ru/app/deal";
import type { MoneyBlock, PartyEstimate } from "@/modules/payments";

const t = dealApp.pay.money;
const p = dealApp.pay;

export type PayMoney = {
  /** «К оплате» — главная сумма блока и сумма на кнопке. */
  amount: bigint;
  rows: { label: string; amount: bigint; total?: boolean; explain?: true }[];
  /** Прошлая попытка (журнал денег): банк отказал или оператор снял запрос на перевод; не было — `null`. */
  note: string | null;
};

/**
 * Деньги экрана оплаты — смета покупателя модуля (`deal.estimate` = `partyEstimate("CLIENT", цена)`, тот же источник, что
 * у блока денег карточки сделки до оплаты): цена по оферте и итого с пояснением «Что это?» (покупатель платит цену без
 * доплат, ADR-015). На экране ничего не
 * считается. Пометка тестового платежа (`isTest`) в v2 не выводится.
 */
export function payMoney(estimate: Pick<PartyEstimate, "priceTiyn" | "totalTiyn">, block: MoneyBlock, manual: boolean): PayMoney {
  const failed = block.kind === "awaiting" && block.payment === "FAILED";
  return {
    amount: estimate.totalTiyn,
    rows: [
      { label: t.price, amount: estimate.priceTiyn },
      { label: t.total, amount: estimate.totalTiyn, total: true, explain: true },
    ],
    note: failed ? (manual ? t.requestWithdrawn : t.failed) : null,
  };
}

/**
 * Отметка действует только для редакции, при которой её поставили: сменилась редакция текста (сервер ответил «текст
 * обновился», экран перечитан) — отметка снята и её ставят заново, как в v1.
 */
export const isAgreed = (agreedVersion: string | null, version: string): boolean => agreedVersion === version;

/** Подпись главной кнопки: онлайн — «Оплатить N ₸»; ручной провайдер — запрос, как перевести: денег нажатие не спишет. */
export const payLabel = (amount: string, manual: boolean): string => (manual ? p.manual.submit : p.submit(amount));

/** Тост на карточке после нажатия: ручной провайдер — запрос отправлен; онлайн — итог операции. */
export function paidToast(data: { status: "PENDING" | "SUCCEEDED" | "FAILED" }, manual: boolean, amount: string): string {
  if (manual) return p.manual.done(amount);
  return data.status === "SUCCEEDED" ? p.done.SUCCEEDED : p.done.PENDING;
}

/**
 * Сумма для копирования в банковское приложение: цифры без пробелов и знака валюты, тиыны через точку, только если они есть
 * («1224000», «101.05»). Тиыны — целые (`bigint`), без дробных чисел.
 */
export function transferAmount(tiyn: bigint): string {
  const cents = tiyn % 100n;
  return `${tiyn / 100n}${cents === 0n ? "" : `.${cents.toString().padStart(2, "0")}`}`;
}
