import QRCode from "qrcode";
import { ru } from "@/i18n/ru";
import { formatPhone, otpauthUrl } from "@/modules/identity";
import { DEFAULT_FURNITURE_TYPES } from "@/verticals/furniture";
import { CLIENTS, EXECUTORS, MEMO_ROUTE, OPERATOR, OPERATOR_TOTP_SECRET, SHOWCASE_REQUESTS } from "./data";

const t = ru.stand.memo;

/** Путь реестра субмерчантов в кабинете оператора (src/app/(app)/operator/submerchants). */
const REGISTRY_PATH = "/operator/submerchants";

export type StandMemoInput = {
  /** Адрес стенда (APP_URL web). */
  appUrl: string;
  /** Секрет TOTP засеянного оператора (STAND_OPERATOR_TOTP_SECRET); нет — константа сида, как у самого сида. */
  operatorTotpSecret?: string;
};

/** Заявка и стороны маршрута памятки (MEMO_ROUTE) — из данных сида: источник правды один. */
function memoRoute() {
  const request = SHOWCASE_REQUESTS.find((r) => r.key === MEMO_ROUTE.request);
  if (!request || typeof request.client !== "string") throw new Error(`Маршрут памятки: нет заявки покупателя ${MEMO_ROUTE.request} в сиде`);
  const type = DEFAULT_FURNITURE_TYPES.find((f) => f.slug === request.type)?.name ?? request.type;
  return { buyer: CLIENTS[request.client], master: EXECUTORS[MEMO_ROUTE.executor].person, type };
}

/**
 * Памятка для PayLink (спека 2026-12-07, 2 п. 7 и 5.2): адрес стенда, телефоны засеянных покупателя, мастера и оператора,
 * маршрут сделки, «код входа — на экране» и QR-код TOTP оператора для приложения-аутентификатора. Текст для терминала
 * (QR — символами с цветами ANSI); тексты — ru.stand.
 */
export async function standMemo({ appUrl, operatorTotpSecret = OPERATOR_TOTP_SECRET }: StandMemoInput): Promise<string> {
  const base = appUrl.replace(/\/+$/, "");
  const { buyer, master, type } = memoRoute();
  const totpUrl = otpauthUrl(OPERATOR.phone, operatorTotpSecret);
  const qr = await QRCode.toString(totpUrl, { type: "terminal", small: true });
  return [
    t.title,
    "",
    t.address(base),
    ru.stand.notRealData,
    t.loginCode,
    "",
    t.peopleTitle,
    t.buyer(buyer.fullName, formatPhone(buyer.phone)),
    t.master(master.fullName, formatPhone(master.phone)),
    t.operator(OPERATOR.fullName, formatPhone(OPERATOR.phone)),
    "",
    t.routeTitle,
    t.route.respond(ru.app.shell.nav.requests, master.fullName, type, buyer.fullName),
    t.route.accept(buyer.fullName),
    t.route.pay,
    t.route.work,
    t.route.operator,
    t.routeOnce,
    t.registry(`${base}${REGISTRY_PATH}`),
    "",
    t.totpTitle,
    t.totpLead,
    qr,
    t.totpSecret(operatorTotpSecret),
    t.totpLink(totpUrl),
    "",
  ].join("\n");
}
