import { describe, expect, it } from "vitest";
import { brand } from "@/config/brand";
import { ru } from "@/i18n/ru";
import { formatPhone } from "@/modules/identity";
import { CLIENTS, EXECUTORS, MEMO_ROUTE, OPERATOR, OPERATOR_TOTP_SECRET, SHOWCASE_REQUESTS } from "./data";
import { standMemo } from "./memo";

const APP_URL = "https://stand.example.kz";
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

describe("памятка стенда для PayLink (npm run stand:memo)", () => {
  it("адрес, телефоны покупателя, мастера и оператора из сида, код входа на экране, строка «тестовый стенд»", async () => {
    const memo = await standMemo({ appUrl: APP_URL });
    const request = SHOWCASE_REQUESTS.find((r) => r.key === MEMO_ROUTE.request)!;
    const buyer = CLIENTS[request.client as keyof typeof CLIENTS];
    for (const piece of [
      APP_URL,
      formatPhone(buyer.phone),
      formatPhone(EXECUTORS[MEMO_ROUTE.executor].person.phone),
      formatPhone(OPERATOR.phone),
      ru.stand.memo.loginCode,
      ru.stand.notRealData,
      `${APP_URL}/operator/submerchants`,
    ]) {
      expect(memo).toContain(piece);
    }
  });

  it("маршрут: какой мастер откликается на заявку какого покупателя — заявка опубликована, мастер одобрен и подходит", async () => {
    const request = SHOWCASE_REQUESTS.find((r) => r.key === MEMO_ROUTE.request);
    expect(request).toBeDefined();
    expect(typeof request!.client).toBe("string");
    expect(request).toMatchObject({ mode: "TENDER", offers: [], address: null });
    expect(request!.publishedDaysAgo).toBeDefined();
    expect(request!.cancelled).toBeUndefined();
    const master = EXECUTORS[MEMO_ROUTE.executor];
    expect(master.registration).toMatchObject({ status: "APPROVED", segment: request!.segment });
    expect(master.specializations).toContain(request!.type);

    const memo = await standMemo({ appUrl: APP_URL });
    const buyer = CLIENTS[request!.client as keyof typeof CLIENTS];
    expect(memo).toContain(ru.stand.memo.route.respond(ru.app.shell.nav.requests, master.person.fullName, "Прихожая", buyer.fullName));
    // Название раздела — подпись вкладки мастера из интерфейса, а не литерал памятки.
    expect(memo).toContain(`раздел «${ru.app.shell.nav.requests}»`);
    expect(memo).toContain(ru.stand.memo.route.accept(buyer.fullName));
    // Заявка маршрута одна: несколько человек идут по очереди или просят пересев.
    expect(memo).toContain(ru.stand.memo.routeOnce);
    expect(ru.stand.memo.routeOnce).toMatch(/по очереди/);
    expect(ru.stand.memo.routeOnce).toContain("senim reseed");
  });

  it("QR и ключ TOTP оператора — по секрету из переменной, без неё — по константе сида", async () => {
    const own = await standMemo({ appUrl: APP_URL, operatorTotpSecret: SECRET });
    expect(own).toMatch(new RegExp(`otpauth://totp/[^\\s]*\\?secret=${SECRET}&`));
    expect(own).toContain(ru.stand.memo.totpSecret(SECRET));
    expect(own).not.toContain(OPERATOR_TOTP_SECRET);
    // QR-код в терминале — блоки символов, а не пустая строка.
    expect(own).toMatch(/[█▀▄]/);

    const fallback = await standMemo({ appUrl: APP_URL });
    expect(fallback).toMatch(new RegExp(`otpauth://totp/[^\\s]*\\?secret=${OPERATOR_TOTP_SECRET}&`));
  });

  it("название — из brand.ts; слов «комиссия» и «эскроу» нет", async () => {
    const memo = await standMemo({ appUrl: APP_URL, operatorTotpSecret: SECRET });
    expect(memo).toContain(brand.name);
    expect(memo).not.toMatch(/комисси|эскроу/i);
  });
});
