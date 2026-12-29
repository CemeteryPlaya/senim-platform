import { beforeEach, describe, expect, it, vi } from "vitest";
import { Children, createElement, Fragment, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ru } from "@/i18n/ru";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import { formatMoney } from "@/kit";
import { openDispute, payForDeal } from "@/modules/deal-core";
import { getOwnKyc, type CurrentUser } from "@/modules/identity";
import { sendOffer } from "@/modules/requests";
import { db } from "@/platform/db";
import { makeAdmin, makeClient, makeExecutor, makeOperator, makeUser } from "../../../test/factories";
import { dealAt, PRICE } from "../../../test/factories/deal";
import { freshBrowser, setEnv } from "../../../test/factories/identity";
import { makePortfolioItem } from "../../../test/factories/companies";
import { makeDraft, makeExecutorWithTerms, makeFurnitureType, makeOpenRequest, offerInput } from "../../../test/factories/requests";
import { signInAs } from "../../../test/factories/session";
import V2Home from "./(home)/page";
import { BuyerHome } from "./_home/BuyerHome";
import { GuideMount } from "./_guides/GuideMount";
import { pendingMilestones } from "./_guides/milestones";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop" }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../test/factories/identity")).nextHeadersMock);
// Сбой чтения документов (identity) и «Готово» главной мастера: обёртки над настоящими функциями.
vi.mock("@/modules/identity", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/modules/identity")>();
  return { ...mod, getOwnKyc: vi.fn(mod.getOwnKyc) };
});
vi.mock("./_guides/milestones", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./_guides/milestones")>();
  return { ...mod, pendingMilestones: vi.fn(mod.pendingMilestones) };
});

const t = ru.app.buyer.home;

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  h.device = "mobile";
});

/** Страница отдаёт серверный компонент-«загрузчик» (async): React в тесте его не ждёт — раскрываем один уровень сами. */
async function render(): Promise<string> {
  const page = await V2Home();
  if (isValidElement(page) && typeof page.type === "function") {
    const component = page.type as (props: unknown) => ReactNode | Promise<ReactNode>;
    return renderToStaticMarkup(createElement(Fragment, null, await component(page.props)));
  }
  return renderToStaticMarkup(page);
}
/** Куда уходит главная: адрес перехода или «page», если она нарисовалась. */
async function where(): Promise<string> {
  try {
    await render();
    return "page";
  } catch (e) {
    const digest = typeof e === "object" && e !== null && "digest" in e ? String((e as { digest: unknown }).digest) : "";
    return digest.startsWith("NEXT_REDIRECT") ? (digest.split(";")[2] ?? "") : digest || "error";
  }
}
const primaries = (out: string) => [...out.matchAll(/<a [^>]*data-primary-action[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => ({ href: m[1], label: m[2] }));
const h2s = (out: string) => [...out.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]);

/** Заказчик, прошедший первые шаги (почта подтверждена), — до входа, чтобы подделка identity взяла его уже готовым. */
async function buyer(fullName = "Сапаров Ерлан Ержанович") {
  const client = await makeClient(fullName);
  await db.user.update({ where: { id: client.id }, data: { emailVerifiedAt: new Date() } });
  return client;
}

describe("главная для покупателя: по одному главному действию", () => {
  it("новый человек: приветствие по имени, первые шаги, «Закажите мебель» — единственная кнопка «Заказать мебель»", async () => {
    await signInAs(await buyer());
    const out = await render();
    expect(out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe("Здравствуйте, Ерлан");
    expect(out).toContain(ru.app.kit.firstSteps.left(4));
    expect(h2s(out)).toContain(t.now.order.title);
    expect(primaries(out)).toEqual([{ href: "/requests/new", label: "Заказать мебель" }]);
    expect(out).not.toContain(t.requests.section);
    expect(out).not.toContain(t.deal.section);
  });

  it("заявка ждёт предложений: «Ждём предложений мастеров», главной кнопки нет, ссылка на заявку", async () => {
    const client = await buyer();
    const requestId = await makeOpenRequest(client);
    await signInAs(client);
    h.device = "desktop";
    const out = await render();
    expect(h2s(out)).toContain(t.now.requestWaiting.title);
    expect(primaries(out)).toEqual([]);
    expect(out).toContain(`href="/requests/${requestId}"`);
  });

  it("заявка с предложением: «Пришло 1 предложение» и «Посмотреть предложения» в заявку", async () => {
    const client = await buyer();
    const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
    await sendOffer(await makeExecutorWithTerms("COMFORT"), offerInput(requestId));
    await signInAs(client);
    const out = await render();
    expect(h2s(out)).toContain(t.now.offers.title(1));
    expect(primaries(out)).toEqual([{ href: `/requests/${requestId}`, label: t.now.offers.action }]);
  });

  it("черновик: «Продолжить заявку» с параметром черновика", async () => {
    const client = await buyer();
    const draftId = await makeDraft(client);
    await signInAs(client);
    const out = await render();
    expect(primaries(out)).toEqual([{ href: `/requests/new?draft=${draftId}`, label: t.now.draft.action }]);
  });

  it("сделка ждёт оплаты: «Оплатить заказ» ведёт в сделку; в карточке — название, ход и «к оплате», без пометок «тестовая»", async () => {
    const client = await buyer();
    const deal = await dealAt("SIGNED", { client });
    await signInAs(client);
    const out = await render();
    expect(primaries(out)).toEqual([{ href: `/deals/${deal.dealId}`, label: t.now.pay.action }]);
    expect(out).toContain(">Тестовый заказ</a>");
    expect(out).toContain(ru.app.deal.stepCaption(2, 6, ru.app.deal.steps[1]));
    expect(out).toContain(ru.common.home.client.toPay);
    expect(out).not.toMatch(/тестов(ый|ая) (платёж|сделк)|демо|комисси|эскроу/i);
  });

  it("сделка идёт, ждём мастера: сумма «в банке под защитой», главной кнопки нет, первых шагов нет", async () => {
    const client = await buyer();
    const deal = await dealAt("IN_PROGRESS", { client });
    await signInAs(client);
    h.device = "desktop";
    const out = await render();
    expect(h2s(out)).toContain(t.now.waiting.waitReady);
    expect(primaries(out)).toEqual([]);
    expect(out).toContain(ru.common.home.client.inBank);
    expect(out).toContain(`href="/deals/${deal.dealId}"`);
    expect(out).not.toContain(ru.app.kit.firstSteps.progressLabel);
  });

  it("мастер 10 дней не начинает: главная не обещает «скоро» и ведёт в сделку", async () => {
    const client = await buyer();
    const { dealId } = await dealAt("PAID_HOLD", { client });
    await db.deal.update({ where: { id: dealId }, data: { paidAt: new Date(Date.now() - 10 * 24 * 3_600_000) } });
    await signInAs(client);
    const out = await render();
    expect(h2s(out)).toContain(ru.app.deal.card.now.waitStart.lateTitle);
    expect(out).not.toContain(t.now.waiting.waitStart);
    expect(out).toMatch(new RegExp(`<a [^>]*href="/deals/${dealId}"[^>]*>${t.now.unknown.link}`));
  });

  it("мебель сдана: «Принять мебель» ведёт в сделку", async () => {
    const client = await buyer();
    const deal = await dealAt("READY", { client });
    await signInAs(client);
    const out = await render();
    expect(primaries(out)).toEqual([{ href: `/deals/${deal.dealId}`, label: t.now.accept.action }]);
  });

  it("запрошен перевод: слова экрана сделки с суммой и ссылка в сделку, а не «Банк подтверждает оплату»", async () => {
    const client = await buyer();
    const deal = await dealAt("SIGNED", { client, provider: "manual" });
    await payForDeal(client, { dealId: deal.dealId });
    await signInAs(client);
    const out = await render();
    expect(h2s(out)).toContain(ru.app.deal.card.now.payTransfer.title(formatMoney(PRICE)));
    expect(primaries(out)).toEqual([]);
    expect(out).toMatch(new RegExp(`<a [^>]*href="/deals/${deal.dealId}"[^>]*>${t.now.unknown.link}`));
    expect(out).not.toContain(t.now.waiting.waitPaymentConfirmation);
  });

  it("мастер открыл спор: «Изложить свою позицию»; завершённая сделка с отзывом его не заслоняет", async () => {
    const client = await buyer();
    const deal = await dealAt("IN_PROGRESS", { client });
    await openDispute(deal.executor, { dealId: deal.dealId, reason: "OTHER", description: "Покупатель не пускает на объект" });
    await signInAs(client);
    expect(primaries(await render())).toEqual([{ href: `/deals/${deal.dealId}/dispute`, label: ru.app.deal.card.now.dispute.position }]);
  });

  it("знакомство — только человеку без заявок и сделок: отправившему заявку «опишите, что нужно» уже не к месту", async () => {
    const introOf = async (user: CurrentUser) => {
      const screen = await BuyerHome({ user, device: "mobile" });
      const mount = Children.toArray((screen.props as { children: ReactNode }).children).find((c) => isValidElement(c) && c.type === GuideMount);
      return isValidElement<{ intro: boolean }>(mount) ? mount.props.intro : null;
    };
    expect(await introOf(await buyer())).toBe(true);

    const withDraft = await buyer();
    await makeDraft(withDraft);
    expect(await introOf(withDraft)).toBe(false);
    const withRequest = await buyer();
    await makeOpenRequest(withRequest);
    expect(await introOf(withRequest)).toBe(false);
  });

  it("чужие заявки и сделки не видны", async () => {
    const other = await buyer("Иванов Пётр Иванович");
    await makeOpenRequest(other);
    await dealAt("IN_PROGRESS", { client: other });
    await signInAs(await buyer());
    const out = await render();
    expect(h2s(out)).toContain(t.now.order.title);
    expect(out).not.toContain(t.deal.section);
  });
});

const m = ru.app.masterRequests;

/** Мастер, прошедший первые шаги: почта подтверждена. */
async function master(opts: Parameters<typeof makeExecutor>[0] = {}) {
  const executor = await makeExecutor(opts);
  await db.user.update({ where: { id: executor.id }, data: { emailVerifiedAt: new Date() } });
  return executor;
}

describe("главная для мастера", () => {
  it("новая заявка: «Сейчас» — новая заявка, одна кнопка ведёт в список новых; в сводке одна новая", async () => {
    const executor = await master({ segment: "COMFORT" });
    await makeOpenRequest(await buyer(), { segment: "COMFORT" });
    await signInAs(executor);
    const out = await render();
    expect(out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toMatch(/^Здравствуйте/);
    expect(h2s(out)).toContain(m.home.now.fresh.title(1));
    expect(primaries(out)).toEqual([{ href: "/executor/requests?f=new", label: m.home.now.fresh.action }]);
    expect(out).toContain(m.home.requests.section);
  });

  it("сделка ждёт запуска: «Начать работу» ведёт в сделку, в карточке строка «вы получите» без суммы покупателя", async () => {
    const client = await buyer();
    const deal = await dealAt("PAID_HOLD", { client });
    await db.user.update({ where: { id: deal.executor.id }, data: { emailVerifiedAt: new Date() } });
    await signInAs(deal.executor);
    h.device = "desktop";
    const out = await render();
    expect(primaries(out)).toEqual([{ href: `/deals/${deal.dealId}`, label: m.home.now.start.action }]);
    expect(out).toContain(ru.app.master.deal.line.protected);
    expect(out).not.toMatch(/комисси|эскроу|демо/i);
  });

  it.each(["PENDING", "REJECTED"] as const)("неодобренный мастер (%s): «/» ведёт на регистрацию — его дом, главной у него нет", async (status) => {
    await signInAs(await master({ status }));
    expect(await where()).toBe("/register/executor");
  });

  it("неодобренный мастер со сделками: тоже на регистрацию (ссылка «Ваши сделки» — на экране статуса)", async () => {
    const executor = await master({ status: "PENDING" });
    await dealAt("SIGNED", { executor });
    await signInAs(executor);
    expect(await where()).toBe("/register/executor");
  });

  it("готовность профиля вместо первых шагов: новый мастер — 0%, после первой цены — 20%; главное действие одно, «Как взять заказ» нет", async () => {
    const r = masterGuides.readiness;
    const executor = await master({ segment: "COMFORT" });
    const requestId = await makeOpenRequest(await buyer(), { segment: "COMFORT" });
    await signInAs(executor);
    const before = await render();
    expect(before).toContain('data-guide="readiness"');
    expect(before).toContain(r.label(0, 5));
    expect(before).not.toContain(ru.app.kit.firstSteps.progressLabel);
    expect(before).not.toContain(`>${m.howTo.title}</h2>`);
    expect(primaries(before)).toHaveLength(1);

    await sendOffer(executor, offerInput(requestId));
    expect(await render()).toContain(r.label(1, 5));
  });

  describe("профиль готов на 100%", () => {
    /** Документы проверены (ответ identity), счёт, «О себе», 3 опубликованные работы и первая цена; готовность уже видели меньше 100%. */
    async function readyMaster() {
      const executor = await master({ segment: "COMFORT" });
      await db.executorProfile.update({ where: { id: executor.executor.id }, data: { about: "Кухни на заказ", payoutIbanLast4: "1234" } });
      await sendOffer(executor, offerInput(await makeOpenRequest(await buyer(), { segment: "COMFORT" })));
      // Один справочник типов на обе фабрики: у фабрик заявок и портфолио свои счётчики slug.
      const type = await makeFurnitureType();
      for (let i = 0; i < 3; i += 1) await makePortfolioItem(executor, { furnitureTypeId: type.id });
      await db.guideMark.createMany({ data: [{ userId: executor.id, key: "intro:EXECUTOR" }, { userId: executor.id, key: "progress:profile-partial" }] });
      await signInAs(executor);
      return executor;
    }
    const lastMilestones = async () => {
      const results = vi.mocked(pendingMilestones).mock.results;
      return (await results[results.length - 1]?.value) as Awaited<ReturnType<typeof pendingMilestones>>;
    };

    // Хук в фигурных скобках: возвращённая функция стала бы «уборкой» после теста (vitest вызвал бы саму подделку).
    beforeEach(() => {
      vi.mocked(pendingMilestones).mockClear();
    });

    it("блока нет; «Профиль готов» — в «Готово» главной", async () => {
      await readyMaster();
      vi.mocked(getOwnKyc).mockResolvedValueOnce({ state: "VERIFIED" } as Awaited<ReturnType<typeof getOwnKyc>>);
      const out = await render();
      expect(out).not.toContain('data-guide="readiness"');
      expect(vi.mocked(pendingMilestones).mock.calls.at(-1)?.[2]).toEqual({ role: "EXECUTOR", profileReady: true });
      expect((await lastMilestones()).map((x) => x.key)).toContain("milestone:profile-ready");
    });

    it("сбой чтения документов: главная рисуется без блока готовности и без «Профиль готов»", async () => {
      await readyMaster();
      vi.mocked(getOwnKyc).mockRejectedValueOnce(new Error("identity недоступен"));
      const out = await render();
      expect(out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toMatch(/^Здравствуйте/);
      expect(out).not.toContain('data-guide="readiness"');
      expect(out).not.toMatch(/Профиль готов на/);
      expect(vi.mocked(pendingMilestones).mock.calls.at(-1)?.[2]).toEqual({ role: "EXECUTOR", profileReady: false });
      expect((await lastMilestones()).map((x) => x.key)).not.toContain("milestone:profile-ready");
    });
  });
});

describe("главная для сотрудников: главная уводит в их дом", () => {
  it("оператор — его главная, администратор — админка; администратор без второго шага — на экран кода", async () => {
    await signInAs(await makeOperator());
    expect(await where()).toBe("/operator");
    freshBrowser();
    const admin = await makeAdmin();
    await signInAs(admin);
    expect(await where()).toBe("/admin");
    freshBrowser();
    await signInAs(admin, undefined, { mfaVerifiedAt: null });
    expect(await where()).toBe(`/operator/mfa?next=${encodeURIComponent("/")}`);
  });

  it("замерщик: без флага preContractFlows — профиль (экрана замеров нет), с флагом — его замеры", async () => {
    await signInAs(await makeUser("MEASURER"));
    expect(await where()).toBe("/profile");
    setEnv({ FEATURE_PRE_CONTRACT_FLOWS: "true" });
    try {
      expect(await where()).toBe("/measurer");
    } finally {
      setEnv({ FEATURE_PRE_CONTRACT_FLOWS: undefined });
    }
  });
});
