import { beforeEach, describe, expect, it, vi } from "vitest";
import { brand } from "@/config/brand";
import { renderToStaticMarkup } from "react-dom/server";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { cancelDeal } from "@/modules/deal-core";
import { computeDealMoney } from "@/modules/payments";
import { db } from "@/platform/db";
import { makeClient, makeOperator } from "../../../../../../test/factories";
import { dealAt, makeDeal, PRICE, signContract } from "../../../../../../test/factories/deal";
import { freshBrowser } from "../../../../../../test/factories/identity";
import { signInAs } from "../../../../../../test/factories/session";
import PayPage from "./page";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop", bankFails: false }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
// Чтение отметок банку у модуля — настоящее; сбой identity включается флагом.
vi.mock("@/modules/deal-core", async (importActual) => {
  const actual = await importActual<typeof import("@/modules/deal-core")>();
  return { ...actual, bankConsentState: (...args: Parameters<typeof actual.bankConsentState>) => (h.bankFails ? Promise.reject(new Error("identity недоступна")) : actual.bankConsentState(...args)) };
});
vi.mock("next/headers", async () => (await import("../../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (importActual) => ({ ...(await importActual<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));

const t = ru.app.deal.pay;
const FORBIDDEN = /комисси|эскроу|тестов|демо|платформ|отклик/i;

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  h.device = "mobile";
  h.bankFails = false;
});

async function buyer() {
  const client = await makeClient("Сапарова Айгерим Ержановна");
  await db.user.update({ where: { id: client.id }, data: { emailVerifiedAt: new Date() } });
  return client;
}

/** Оферта заключена; согласия на передачу банку — только у перечисленных сторон. */
async function signed(bankConsents: readonly ("CLIENT" | "EXECUTOR")[], provider: "mock" | "manual" = "mock") {
  const client = await buyer();
  const f = await makeDeal({ client, bankConsents, provider });
  await signContract(f.dealId);
  await signInAs(client);
  return f;
}

const render = async (id: string) => renderToStaticMarkup(await PayPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));

async function outcome(run: () => Promise<string>): Promise<string> {
  try {
    await run();
    return "page";
  } catch (e) {
    const digest = typeof e === "object" && e !== null && "digest" in e ? String((e as { digest: unknown }).digest) : "";
    return digest || "error";
  }
}
const redirectTo = (href: string) => expect.stringMatching(new RegExp(`^NEXT_REDIRECT;[a-z]+;${href.replace(/[/?]/g, "\\$&")};`));

const plain = (out: string) => out.replace(/<[^>]*>/g, " ").replace(/&nbsp;| | /g, " ");
const money = (tiyn: bigint) => formatMoney(tiyn).replace(/[  ]/g, " ");
const shown = (out: string) => plain(out).replaceAll("Тестовый заказ", "");
const primaries = (out: string) => [...out.matchAll(/<button[^>]*data-primary-action[^>]*>([\s\S]*?)<\/button>/g)].map((m) => ({ tag: m[0], text: plain(m[1] ?? "").trim() }));

describe("экран оплаты", () => {
  it("согласие ещё не дано: смета модуля, «Где будут деньги», текст согласия с отметкой; «Оплатить N ₸» отключена с причиной", async () => {
    const f = await signed(["EXECUTOR"]);
    const out = await render(f.dealId);
    const m = computeDealMoney(PRICE);
    expect(out.match(/<h1/g)).toHaveLength(1);
    expect(out).toContain(`>${t.title}<`);
    expect(out).toContain(`href="/deals/${f.dealId}"`);
    for (const sum of [m.priceTiyn, m.buyerTotalTiyn]) expect(plain(out)).toContain(money(sum));
    expect(m.buyerTotalTiyn).toBe(m.priceTiyn);
    expect(plain(out)).not.toContain("Защита сделки");
    expect(plain(out)).toContain(t.money.explain.label);
    expect(plain(out)).toContain(t.where.section);
    expect(plain(out)).toContain(ru.consent.documents.BANK_TRANSFER.title);
    // Редакция — как на экране согласия этапа 2; плашки «Черновик…» нет.
    expect(plain(out)).toContain(ru.app.onboarding.consent.edition(ru.consent.documents.BANK_TRANSFER.version));
    expect(plain(out)).toContain("Редакция от 30 ноября 2026");
    expect(plain(out)).not.toMatch(/черновик|юридической проверки/i);
    expect(plain(out)).toContain(t.consent.scrollHint);
    expect(plain(out)).toContain(t.consent.agree);
    expect(primaries(out)).toHaveLength(1);
    expect(primaries(out)[0]?.text).toContain(money(m.buyerTotalTiyn));
    expect(primaries(out)[0]?.tag).toMatch(/\sdisabled=""/);
    expect(plain(out)).toContain(t.disabledReason);
    // Рядом с кнопкой: это вся цена, один раз и до начала работ; мастер аванса не получает.
    expect(plain(out)).toContain(t.fullPayment);
    expect(plain(out).indexOf(t.fullPayment)).toBeLessThan(plain(out).indexOf(t.disabledReason));
    expect(shown(out)).not.toMatch(FORBIDDEN);
  });

  it("согласие уже дано: «Согласие дано» без отметки, «Оплатить N ₸» доступна", async () => {
    const f = await signed(["CLIENT", "EXECUTOR"]);
    const out = await render(f.dealId);
    expect(plain(out)).toContain(t.consent.given);
    expect(plain(out)).not.toContain(t.consent.agree);
    expect(primaries(out)).toHaveLength(1);
    expect(primaries(out)[0]?.text).toBe(t.submit(formatMoney(computeDealMoney(PRICE).buyerTotalTiyn)));
    expect(primaries(out)[0]?.tag).not.toMatch(/\sdisabled=""/);
    // Онлайн-провайдер: про перевод по реквизитам ничего нет.
    expect(plain(out)).not.toContain(ru.app.deal.openDocument.CONTRACT);
  });

  it("ручной провайдер: «Запросить, как перевести», до согласия — через платёжного партнёра, как перевести — подскажет поддержка (ссылка на почту), PDF оферты и когда деньги будут под защитой", async () => {
    const f = await signed(["CLIENT", "EXECUTOR"], "manual");
    const out = await render(f.dealId);
    const amount = formatMoney(computeDealMoney(PRICE).buyerTotalTiyn);
    expect(primaries(out)).toHaveLength(1);
    expect(primaries(out)[0]?.text).toBe(t.manual.submit);
    expect(plain(out)).toContain(t.fullPayment);
    // Что даст нажатие и как передумать — до текста согласия, а не после него.
    expect(plain(out).indexOf(t.manual.changedMind)).toBeGreaterThan(0);
    expect(plain(out).indexOf(t.manual.changedMind)).toBeLessThan(plain(out).indexOf(t.consent.section));
    expect(plain(out)).toContain(money(computeDealMoney(PRICE).buyerTotalTiyn));
    expect(plain(out)).toContain(t.manual.hint(amount).replace(/[  ]/g, " "));
    expect(out).toContain(`href="mailto:${brand.support.email}"`);
    expect(plain(out)).toContain(t.manual.support);
    expect(plain(out)).toContain(t.manual.protectedAfter);
    const contract = await db.document.findFirstOrThrow({ where: { dealId: f.dealId, kind: "CONTRACT" } });
    expect(out).toContain(`href="/api/documents/${contract.id}/pdf"`);
    expect(out).toMatch(/target="_blank"/);
  });

  it("мастер не дал согласие: чего ждём и ссылка на переписку; главное действие — «Дать согласие заранее»", async () => {
    const f = await signed([]);
    const out = await render(f.dealId);
    expect(plain(out)).toContain(t.waitMaster.title);
    expect(plain(out)).toContain(t.waitMaster.body);
    expect(out).toContain(`href="/chats/${f.offerId}"`);
    expect(plain(out)).toContain(t.consent.agree);
    expect(primaries(out)).toHaveLength(1);
    expect(primaries(out)[0]?.text).toBe(t.consent.giveAhead);
    expect(plain(out)).not.toMatch(/Оплатить/);
  });

  it("своё согласие дано, мастер — нет: «Ваше согласие дано, ждём мастера», действий нет", async () => {
    const given = await signed(["CLIENT"]);
    const out = await render(given.dealId);
    expect(plain(out)).toContain(t.waitMaster.titleMineGiven);
    expect(plain(out)).toContain(t.consent.given);
    expect(plain(out)).not.toContain(t.consent.giveAhead);
    expect(out).toContain(`href="/chats/${given.offerId}"`);
    expect(primaries(out)).toHaveLength(0);
  });


  it("на компьютере — две колонки, одно главное действие", async () => {
    const f = await signed(["CLIENT", "EXECUTOR"]);
    h.device = "desktop";
    const out = await render(f.dealId);
    expect(primaries(out)).toHaveLength(1);
    expect(out).toContain("desktop:grid");
  });
});

describe("ворота экрана оплаты: не шаг оплаты — карточка сделки", () => {
  it("оферта не подписана, уже оплачено, сделка отменена — на карточку сделки", async () => {
    const client = await buyer();
    await signInAs(client);
    const unsigned = await makeDeal({ client });
    expect(await outcome(() => render(unsigned.dealId))).toEqual(redirectTo(`/deals/${unsigned.dealId}`));
    const paid = await dealAt("PAID_HOLD", { client });
    expect(await outcome(() => render(paid.dealId))).toEqual(redirectTo(`/deals/${paid.dealId}`));
    const cancelled = await dealAt("SIGNED", { client });
    await cancelDeal(client, { dealId: cancelled.dealId });
    expect(await outcome(() => render(cancelled.dealId))).toEqual(redirectTo(`/deals/${cancelled.dealId}`));
  });

  it("manual: оплата ждёт банк — на карточку сделки («Ждём подтверждения оплаты»), второй оплаты нет", async () => {
    const client = await buyer();
    const f = await dealAt("SIGNED", { client, provider: "manual" });
    const { payForDeal } = await import("@/modules/deal-core");
    await payForDeal(f.client, { dealId: f.dealId });
    await signInAs(client);
    expect(await outcome(() => render(f.dealId))).toEqual(redirectTo(`/deals/${f.dealId}`));
  });

  it("чтение отметок банку упало (identity недоступна) — карточка сделки, а не ошибка 500", async () => {
    const f = await signed(["CLIENT", "EXECUTOR"]);
    h.bankFails = true;
    expect(await outcome(() => render(f.dealId))).toEqual(redirectTo(`/deals/${f.dealId}`));
  });

  it("чужая сделка — 404; мастер — карточка сделки v2, оператор — своя карточка сделки v2", async () => {
    const f = await signed(["CLIENT", "EXECUTOR"]);
    await signInAs(await buyer());
    expect(await outcome(() => render(f.dealId))).toMatch(/NEXT_HTTP_ERROR_FALLBACK;404/);
    // Мастер, прошедший первые шаги: иначе ворота уведут его на шаг онбординга раньше развилки ролей.
    await db.user.update({ where: { id: f.executor.id }, data: { emailVerifiedAt: new Date() } });
    await signInAs(f.executor);
    expect(await outcome(() => render(f.dealId))).toEqual(redirectTo(`/deals/${f.dealId}`));
    await signInAs(await makeOperator());
    expect(await outcome(() => render(f.dealId))).toEqual(redirectTo(`/operator/deals/${f.dealId}`));
  });
});
