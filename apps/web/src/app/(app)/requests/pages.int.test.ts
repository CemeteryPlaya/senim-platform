import { isRedirectError } from "next/dist/client/components/redirect-error";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import type { CurrentUser } from "@/modules/identity";
import { sendOffer } from "@/modules/requests";
import { db } from "@/platform/db";
import { makeClient, makeExecutor } from "../../../../test/factories";
import { makePortfolioItem } from "../../../../test/factories/companies";
import { setEnv } from "../../../../test/factories/identity";
import { makeDraft, makeFurnitureType, makeOpenRequest, offerInput } from "../../../../test/factories/requests";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop", user: null as CurrentUser | null, asked: [] as string[] }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../test/factories/identity")).nextHeadersMock);
// Роутера приложения в статическом рендере нет; остальное (notFound, redirect) — настоящее.
vi.mock("next/navigation", async (importActual) => ({ ...(await importActual<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined, replace: () => undefined }) }));
vi.mock("@/app/(app)/_shell/auth", async (original) => ({
  ...(await original<object>()),
  requireBuyer: async (next: string) => {
    h.asked.push(next);
    return h.user!;
  },
  // Шаги заявки сначала узнают, не мастер ли пришёл (ADR-023), и только потом пускают через ворота покупателя.
  requireV2User: async () => h.user!,
}));

const { default: MyRequestsPage } = await import("./(list)/page");
const { default: NewRequestPage } = await import("./new/page");

const list = ru.app.requests.list;
const w = ru.app.requests.wizard;
type Params = Record<string, string>;

/** Страница → разметка, 404 или адрес перехода. */
async function render(page: (props: { searchParams: Promise<Params> }) => Promise<ReactElement | undefined>, params: Params = {}) {
  try {
    const element = await page({ searchParams: Promise.resolve(params) });
    return { html: renderToStaticMarkup(element!) };
  } catch (e) {
    if (isRedirectError(e)) return { redirect: e.digest.split(";")[2] };
    if (e instanceof Error && "digest" in e && String((e as { digest: unknown }).digest).includes("404")) return { notFound: true };
    throw e;
  }
}

const primaryCount = (html: string) => html.split("data-primary-action").length - 1;

beforeEach(async () => {
  h.device = "mobile";
  h.asked = [];
  h.user = await makeClient();
});

describe("«Мои заявки»", () => {
  it("пусто — обучающий экран с одним действием «Заказать мебель»; ворота получают адрес с параметрами", async () => {
    const { html } = await render(MyRequestsPage, { status: "draft" });
    expect(html).toContain(list.emptyTitle);
    expect(html).toContain('href="/requests/new"');
    expect(primaryCount(html!)).toBe(1);
    expect(h.asked).toEqual(["/requests?status=draft"]);
  });

  it("черновик ведёт в мастер, отправленная — на карточку; чужих заявок нет; одно главное действие на обоих устройствах", async () => {
    const draft = await makeDraft(h.user!);
    const sent = await makeOpenRequest(h.user!);
    const foreign = await makeDraft(await makeClient());
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const { html } = await render(MyRequestsPage);
      expect(html).toContain(`href="/requests/new?draft=${draft}"`);
      expect(html).toContain(`href="/requests/${sent}"`);
      expect(html).not.toContain(foreign);
      expect(html).toContain(ru.app.requests.state.draft);
      expect(html).toContain(ru.app.requests.state.waiting);
      // Телефон — «Заказать мебель» в доке; компьютер — только в шапке (оболочка), карточки над списком нет (аудит).
      expect(primaryCount(html!)).toBe(device === "mobile" ? 1 : 0);
      expect(html!.split("<h1").length - 1).toBe(1);
    }
  });
});

describe("мастер заявки", () => {
  it("новый — шаг 1 из 5, «Назад: Заявки»", async () => {
    const { html } = await render(NewRequestPage);
    expect(html).toContain(w.start.title);
    expect(html).toContain(ru.app.kit.wizard.step(1, 5));
    expect(html).toContain('href="/requests"');
    expect(primaryCount(html!)).toBe(1);
  });

  it("черновик без шага открывает первый незаполненный, с шагом — запрошенный, если он уже пройден", async () => {
    const draft = await makeDraft(h.user!);
    await db.request.update({ where: { id: draft }, data: { wizardStep: 2 } });
    expect((await render(NewRequestPage, { draft })).html).toContain(w.room.title);
    expect((await render(NewRequestPage, { draft, step: "segment" })).html).toContain(w.segment.title);
    expect((await render(NewRequestPage, { draft, step: "send" })).html).toContain(w.room.title);
  });

  it("сводка последнего шага: строки ведут на свои шаги, действие «Отправить мастерам»", async () => {
    const draft = await makeDraft(h.user!);
    const { html } = await render(NewRequestPage, { draft, step: "send" });
    expect(html).toContain(w.send.title);
    expect(html).toContain(w.submit);
    expect(html).toContain(`href="/requests/new?draft=${draft}&amp;step=place"`);
  });

  it("«Город и срок»: до этого шага город пуст, «Астана» из базы не подставляется", async () => {
    const draft = await makeDraft(h.user!);
    await db.request.update({ where: { id: draft }, data: { wizardStep: 3, city: "Астана" } });
    const city = async () => (await render(NewRequestPage, { draft, step: "place" })).html?.match(/<input[^>]*name="city"[^>]*>/)?.[0];
    expect(await city()).toContain('value=""');
    await db.request.update({ where: { id: draft }, data: { wizardStep: 4 } });
    expect(await city()).toContain('value="Астана"');
  });

  it("черновик: «Удалить черновик» на каждом шаге; до черновика кнопки нет", async () => {
    const draft = await makeDraft(h.user!);
    for (const step of ["start", "segment", "room", "place", "send"]) {
      const { html } = await render(NewRequestPage, { draft, step });
      expect(html, step).toContain(w.remove.action);
      expect(primaryCount(html!), step).toBe(1);
    }
    expect((await render(NewRequestPage)).html).not.toContain(w.remove.action);
  });

  it("черновик из отменённой заявки (repeated): что перенеслось и что сделать", async () => {
    const draft = await makeDraft(h.user!);
    const { html } = await render(NewRequestPage, { draft, repeated: "all,design" });
    for (const line of [w.repeated.title, w.repeated.toAll, w.repeated.design]) expect(html).toContain(line);
    const plain = await render(NewRequestPage, { draft, repeated: "1" });
    expect(plain.html).toContain(w.repeated.title);
    expect(plain.html).not.toContain(w.repeated.toAll);
    expect((await render(NewRequestPage, { draft })).html).not.toContain(w.repeated.title);
  });

  it("прямая заявка: на шаге места — «Показать заявку всем мастерам», при другом городе — предупреждение", async () => {
    const executor = await makeExecutor();
    const draft = await makeDraft(h.user!);
    await db.request.update({ where: { id: draft }, data: { mode: "DIRECT", targetExecutorId: executor.executor.id, city: "Костанай" } });
    const all = w.place.toAll;
    const { html } = await render(NewRequestPage, { draft, step: "place" });
    expect(html).toContain(all.action);
    expect(html).toContain(all.otherCity("Астана"));
    await db.request.update({ where: { id: draft }, data: { mode: "TENDER", targetExecutorId: null } });
    expect((await render(NewRequestPage, { draft, step: "place" })).html).not.toContain(all.action);
  });

  it("чужой и несуществующий черновик — 404; отправленный — на свою карточку", async () => {
    const foreign = await makeDraft(await makeClient());
    expect(await render(NewRequestPage, { draft: foreign })).toEqual({ notFound: true });
    expect(await render(NewRequestPage, { draft: "no-such" })).toEqual({ notFound: true });
    const sent = await makeOpenRequest(h.user!);
    expect(await render(NewRequestPage, { draft: sent })).toEqual({ redirect: `/requests/${sent}` });
  });

  it("«Хочу похожее» (like=): заявка мастеру работы, «Назад» — в его профиль; чужая или несуществующая работа — 404", async () => {
    const executor = await makeExecutor();
    const item = await makePortfolioItem(executor);
    const label = ru.common.executorLabel(executor.executor.publicNumber);
    const { html } = await render(NewRequestPage, { like: item.id });
    expect(html).toContain(w.directFor(label));
    expect(html).toContain(`href="/executors/${executor.executor.publicNumber}"`);
    expect(await render(NewRequestPage, { like: "no-such-work" })).toEqual({ notFound: true });
    const both = await makeExecutor({ status: "REJECTED", roles: ["EXECUTOR", "CLIENT"] });
    const own = await makePortfolioItem(both);
    h.user = { ...both, role: "CLIENT" };
    expect(await render(NewRequestPage, { like: own.id })).toEqual({ notFound: true });
  });

  it("уровень: вилка цены от трёх предложений на тот же тип и уровень (с оговоркой), меньше — без строки цены", async () => {
    const type = await makeFurnitureType();
    const other = await makeClient();
    for (const price of [500_000, 600_000, 700_000]) {
      const requestId = await makeOpenRequest(other, { segment: "COMFORT", typeId: type.id });
      await sendOffer(await makeExecutor({ segment: "COMFORT" }), offerInput(requestId, price));
    }
    const draft = await makeDraft(h.user!, { typeId: type.id });
    const { html } = await render(NewRequestPage, { draft, step: "segment" });
    const text = html!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain(w.segment.price(formatMoney(50_000_000n), formatMoney(70_000_000n)).replace(/\s+/g, " "));
    expect(text).toContain(w.segment.priceNote(3).replace(/\s+/g, " "));
    // Эконом и Премиум — предложений нет: строки цены у них нет, о цене говорит подзаголовок (один раз).
    expect(text.split("Обычно ").length - 1).toBe(1);
    expect(text.split(w.segment.lead).length - 1).toBe(1);

    const lonely = await makeDraft(h.user!);
    const plain = (await render(NewRequestPage, { draft: lonely, step: "segment" })).html!;
    expect(plain).not.toContain("Обычно ");
    expect(plain).not.toContain(w.segment.priceNote(3));
  });

  it("на шагах v2 нет слова «исполнитель», кроме подписи мастера прямой заявки", async () => {
    const executor = await makeExecutor();
    const label = ru.common.executorLabel(executor.executor.publicNumber);
    const plainDraft = await makeDraft(h.user!);
    const pages = [{}, ...(["start", "segment", "room", "place", "send"] as const).map((step) => ({ draft: plainDraft, step }))];
    for (const params of [...pages, { executor: String(executor.executor.publicNumber) }]) {
      const { html } = await render(NewRequestPage, params);
      expect(html!.split(label).join("")).not.toMatch(/исполнител/i);
    }
  });

  it("прямая заявка: «Заявка для: Исполнитель №N» без имени; неверный, несуществующий или свой номер — 404", async () => {
    const executor = await makeExecutor({ legalName: "ИП Секретный" });
    const { html } = await render(NewRequestPage, { executor: String(executor.executor.publicNumber) });
    expect(html).toContain(w.directFor(ru.common.executorLabel(executor.executor.publicNumber)));
    expect(html).not.toContain("Секретный");
    // «Назад» с первого шага — в профиль мастера с его подписью.
    expect(html).toContain(`href="/executors/${executor.executor.publicNumber}"`);

    for (const executorParam of ["abc", "0", "999999999"]) expect(await render(NewRequestPage, { executor: executorParam })).toEqual({ notFound: true });
    const both = await makeExecutor({ status: "REJECTED", roles: ["EXECUTOR", "CLIENT"] });
    h.user = { ...both, role: "CLIENT" };
    expect(await render(NewRequestPage, { executor: String(both.executor.publicNumber) })).toEqual({ notFound: true });
  });
});

describe("мастер не заказывает (ADR-023, флаг oneRole)", () => {
  beforeEach(() => setEnv({ FEATURE_ONE_ROLE: "true" }));
  afterEach(() => setEnv({ FEATURE_ONE_ROLE: undefined }));
  const refused = ru.oneRole.orderRefused;

  it.each(["PENDING", "APPROVED"] as const)("анкета %s, роль мастера: вместо шагов — почему нельзя, одно действие «На главную»", async (status) => {
    h.user = await makeExecutor({ status, roles: ["EXECUTOR", "CLIENT"] });
    for (const params of [{}, { executor: "1" }, { like: "any" }] as Params[]) {
      const { html } = await render(NewRequestPage, params);
      expect(html).toContain(refused.now);
      expect(html).toContain(refused.home);
      expect(html).not.toContain(w.submit);
      expect(primaryCount(html!)).toBe(1);
      expect(html!.split("<h1").length - 1).toBe(1);
    }
  });

  it("роль покупателя: прежний черновик можно только удалить, действие — в роль мастера; отправленная — на свою карточку", async () => {
    const client = h.user!;
    const [draft, sent] = [await makeDraft(client), await makeOpenRequest(client)];
    const master = await makeExecutor();
    h.user = { ...client, roles: ["CLIENT", "EXECUTOR"], executor: master.executor };

    const { html } = await render(NewRequestPage, { draft, step: "send" });
    expect(html).toContain(refused.now);
    expect(html).toContain(w.remove.action);
    expect(html).toContain('href="/switch-role?to=EXECUTOR"');
    expect(html).not.toContain(w.submit);
    expect(await render(NewRequestPage, { draft: sent })).toEqual({ redirect: `/requests/${sent}` });
  });

  it("«Мои заявки» мастера: прежние заявки видны, «Заказать мебель» нет", async () => {
    const client = h.user!;
    const sent = await makeOpenRequest(client);
    expect((await render(MyRequestsPage)).html).toContain('href="/requests/new"');
    h.user = { ...client, roles: ["CLIENT", "EXECUTOR"], executor: (await makeExecutor()).executor };
    const { html } = await render(MyRequestsPage);
    expect(html).toContain(`href="/requests/${sent}"`);
    expect(html).not.toContain('href="/requests/new"');
  });
});
