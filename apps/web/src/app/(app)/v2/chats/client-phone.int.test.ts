import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import type { CurrentUser } from "@/modules/identity";
import { db } from "@/platform/db";
import { makeOfferThread } from "../../../../../test/factories/companies";
import { freshBrowser, setEnv } from "../../../../../test/factories/identity";
import { signInAs } from "../../../../../test/factories/session";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop", user: null as CurrentUser | null }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("@/app/(app)/_shell/auth", async (original) => ({
  ...(await original<object>()),
  requireParty: async () => ({ user: h.user!, side: h.user!.role }),
}));

const { default: ChatPage } = await import("./[offerId]/page");
const { revokeClientPhoneAction, sendMessageAction, shareClientPhoneAction } = await import("./actions");

// «Показать мой телефон мастеру» до оферты (флаг clientPhoneConsent) в переписке v2 — как `ClientPhone` v1, те же функции
// модуля companies (`getChat().clientPhone`, `shareClientPhone`, `revokeClientPhone`). Флаг выключен — ни кнопки, ни номера,
// действие отказывает; включён — после переписки покупатель показывает номер, мастер видит его, скрыть можно в любой момент.

const p = ru.app.chat.room.phone;
const PHONE = "+77015550199";
const page = async (offerId: string) => renderToStaticMarkup(await ChatPage({ params: Promise.resolve({ offerId }) }));
const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;| /g, " ");
const primaries = (html: string) => html.split("data-primary-action").length - 1;

/** Предложение без оферты, обе стороны уже написали друг другу. */
async function talked() {
  const thread = await makeOfferThread();
  await db.user.update({ where: { id: thread.client.id }, data: { phone: PHONE } });
  await signInAs(thread.client);
  await sendMessageAction({ offerId: thread.offerId, text: "Здравствуйте, когда сможете приехать?" });
  await signInAs(thread.executor);
  await sendMessageAction({ offerId: thread.offerId, text: "Здравствуйте, в пятницу." });
  return thread;
}

beforeEach(() => {
  h.device = "mobile";
  freshBrowser({ "user-agent": "vitest" });
  setEnv({ FEATURE_CLIENT_PHONE_CONSENT: "false" });
});

describe("телефон покупателя до оферты", () => {
  it("флаг выключен — у покупателя нет кнопки, у мастера нет номера; действие — FORBIDDEN без записи", async () => {
    const thread = await talked();
    h.user = thread.client;
    expect(await page(thread.offerId)).not.toContain(p.share);
    await signInAs(thread.client);
    expect(await shareClientPhoneAction({ offerId: thread.offerId })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect((await db.offer.findUniqueOrThrow({ where: { id: thread.offerId } })).clientPhoneSharedAt).toBeNull();
    h.user = thread.executor;
    expect(plain(await page(thread.offerId))).not.toContain(ru.app.masterDeal.chat.room.clientPhone);
  });

  it("флаг включён — покупатель показывает номер (с подтверждением), мастер видит «Позвонить»; скрыть — номера нет; главного действия нет", async () => {
    setEnv({ FEATURE_CLIENT_PHONE_CONSENT: "true" });
    const thread = await talked();
    h.user = thread.client;
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const html = await page(thread.offerId);
      expect(html).toContain(p.share);
      expect(primaries(html)).toBe(0);
    }

    await signInAs(thread.client);
    const shared = await shareClientPhoneAction({ offerId: thread.offerId });
    expect(shared).toMatchObject({ ok: true, data: { clientPhone: { for: "client", shared: true } } });
    expect(await shareClientPhoneAction({ offerId: thread.offerId })).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(plain(await page(thread.offerId))).toContain(p.shared);

    h.user = thread.executor;
    const master = await page(thread.offerId);
    expect(plain(master)).toContain(ru.app.masterDeal.chat.room.clientPhone);
    expect(master).toContain(`href="tel:${PHONE}"`);
    expect(plain(master)).not.toMatch(/заказчик|отклик/i);

    await signInAs(thread.client);
    expect(await revokeClientPhoneAction({ offerId: thread.offerId })).toMatchObject({ ok: true, data: { clientPhone: { for: "client", shared: false } } });
    expect(await page(thread.offerId)).not.toContain(`tel:${PHONE}`);
  });

  it("флаг включён, но ещё не переписывались — кнопки нет", async () => {
    setEnv({ FEATURE_CLIENT_PHONE_CONSENT: "true" });
    const thread = await makeOfferThread();
    h.user = thread.client;
    expect(await page(thread.offerId)).not.toContain(p.share);
  });
});
