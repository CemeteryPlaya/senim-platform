import { isRedirectError } from "next/dist/client/components/redirect-error";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import type { ActionResult } from "@/platform/action";
import { db } from "@/platform/db";
import { makeClient, makeExecutor, makeOperator } from "../../../../../test/factories";
import { makeFurnitureType, makePortfolioItem } from "../../../../../test/factories/companies";
import { freshBrowser, setEnv } from "../../../../../test/factories/identity";
import { signInAs } from "../../../../../test/factories/session";
import { identityFake } from "../../../../../test/stubs/identity";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop" }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
}));
// Действия сервера в статическом рендере профиля не вызываются.
vi.mock("../../_shell/session-actions", () => ({ logout: vi.fn() }));
vi.mock("../../_shell/theme-actions", () => ({ chooseTheme: vi.fn(async () => undefined) }));

const { default: FeedPage } = await import("./page");
const { default: ItemPage } = await import("./[id]/page");
const { setFeaturedAction } = await import("./[id]/actions");
const { default: ProfilePage } = await import("../profile/(main)/page");
const { default: NewRequestPage } = await import("../requests/new/page");

// «Вдохновение» (флаг inspiration, Фаза 2) на новых компонентах. Флаг выключен — экранов и строки в профиле нет (404),
// включён — лента и работа через те же функции модуля companies, что v1; «Хочу похожее» открывает мастер заявки v2.

const t = ru.companies.inspiration;
const flag = (on: boolean) => setEnv({ FEATURE_INSPIRATION: on ? "true" : undefined });

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  setEnv({ SMS_PROVIDER: "mock" });
  identityFake.now = () => new Date();
  h.device = "mobile";
  flag(false);
});

/** Страница → разметка, адрес перехода или `404`. */
async function outcome(page: () => Promise<ReactElement>): Promise<string> {
  try {
    return renderToStaticMarkup(await page());
  } catch (e) {
    if (isRedirectError(e)) return `redirect:${e.digest.split(";")[2]}`;
    const digest = typeof e === "object" && e !== null && "digest" in e ? String((e as { digest: unknown }).digest) : "";
    if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return "404";
    throw e;
  }
}

const feed = (params: Record<string, string> = {}) => outcome(() => FeedPage({ searchParams: Promise.resolve(params) }));
const item = (id: string) => outcome(() => ItemPage({ params: Promise.resolve({ id }) }));
const profile = () => outcome(() => ProfilePage());
const wizard = (params: Record<string, string>) => outcome(() => NewRequestPage({ searchParams: Promise.resolve(params) }));
const primaries = (out: string) => out.split("data-primary-action").length - 1;
const amp = (href: string) => href.replaceAll("&", "&amp;");

async function run<T>(p: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  return p;
}

/** Покупатель, прошедший первые шаги (почта подтверждена), вошёл. */
async function buyer() {
  const user = await makeClient("Сапаров Ерлан");
  await db.user.update({ where: { id: user.id }, data: { email: "erlan@mail.kz", emailVerifiedAt: new Date() } });
  await signInAs(user);
  return user;
}

/** Опубликованная работа подтверждённого мастера: видна в ленте и каталоге. */
async function work(title = "Светлая кухня") {
  const executor = await makeExecutor();
  const kitchen = await makeFurnitureType({ slug: `kitchen-${crypto.randomUUID().slice(0, 8)}`, name: "Кухня" });
  const it = await makePortfolioItem(executor, { furnitureTypeId: kitchen.id, title, style: "loft", priceFrom: 1_200_000, description: "Фасады из шпона." });
  return { executor, item: it, type: kitchen };
}

describe("флаг inspiration выключен: «Вдохновения» нет", () => {
  it("лента и работа — «Страница не найдена» гостю и вошедшему; строки в профиле нет", async () => {
    const { item: w } = await work();
    expect(await feed()).toBe("404");
    expect(await item(w.id)).toBe("404");
    await buyer();
    expect(await feed()).toBe("404");
    expect(await item(w.id)).toBe("404");
    const out = await profile();
    expect(out).toContain(ru.app.profile.rows.notifications);
    expect(out).not.toContain("/v2/inspiration");
  });

  it("подборку оператор не ведёт: модуль отказывает", async () => {
    const { item: w } = await work();
    await signInAs(await makeOperator(), undefined, { mfaVerifiedAt: new Date() });
    expect(await run(setFeaturedAction({ itemId: w.id, featured: true }))).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect((await db.portfolioItem.findUniqueOrThrow({ where: { id: w.id } })).featured).toBe(false);
  });
});

describe("флаг inspiration включён", () => {
  beforeEach(() => flag(true));

  it("лента гостю: карточка ведёт на работу v2, чипы фильтров, без главного действия; на обоих устройствах", async () => {
    const { item: w, type } = await work();
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const out = await feed();
      expect(out).toContain(`href="/v2/inspiration/${w.id}"`);
      expect(out).toContain("Светлая кухня");
      expect(out).toContain(amp(`/v2/inspiration?type=${type.slug}`));
      expect(out).toContain('href="/v2/inspiration?style=loft"');
      expect(out).toContain(t.shownOf(1));
      expect(primaries(out)).toBe(0);
      expect(out.split("<h1").length - 1).toBe(1);
      expect(out).toContain('href="/v2"');
    }
  });

  it("фильтр без работ — «Оставить заявку» единственным главным действием и «Сбросить фильтры»", async () => {
    await work();
    const out = await feed({ style: "scandi" });
    expect(out).toContain(t.empty.title);
    expect(out).toContain('href="/v2/requests/new"');
    expect(out).toContain(t.filters.reset);
    expect(primaries(out)).toBe(1);
  });

  it("работа: факты, исполнитель — ссылка на профиль v2, «Хочу похожее» ведёт в мастер заявки v2 с like; одно главное действие", async () => {
    const { item: w, executor } = await work();
    const ex = await db.executorProfile.findUniqueOrThrow({ where: { id: executor.executor.id } });
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const out = await item(w.id);
      expect(out).toContain("Светлая кухня");
      expect(out).toContain("Фасады из шпона.");
      expect(out).toContain(`href="/v2/executors/${ex.publicNumber}"`);
      expect(out).toContain(`href="/v2/requests/new?like=${w.id}"`);
      expect(out).toContain(t.detail.wantSimilar);
      expect(out).toContain(t.detail.guestHint);
      expect(out).toContain('href="/v2/inspiration"');
      expect(primaries(out)).toBe(1);
    }
    expect(await item("no-such-work")).toBe("404");
  });

  it("«Хочу похожее»: мастер заявки v2 принимает like — заявка мастеру этой работы", async () => {
    const { item: w, executor } = await work();
    await buyer();
    expect(await item(w.id)).toContain(t.detail.wantSimilarHint);
    const out = await wizard({ like: w.id });
    expect(out).toContain(ru.app.requests.wizard.directFor(ru.common.executorLabel(executor.executor.publicNumber)));
    expect(out).toContain(`href="/v2/executors/${executor.executor.publicNumber}"`);
  });

  it("покупатель: «Вдохновение» строкой в профиле", async () => {
    await buyer();
    expect(await profile()).toContain('href="/v2/inspiration"');
  });

  it("своя работа мастера: пояснение вместо «Хочу похожее»", async () => {
    const { item: w, executor } = await work();
    await db.user.update({ where: { id: executor.id }, data: { email: "m@mail.kz", emailVerifiedAt: new Date() } });
    await signInAs(executor);
    const out = await item(w.id);
    expect(out).toContain(t.detail.own);
    expect(out).not.toContain("like=");
  });

  it("оператор ведёт подборку: «В подборку» — главная кнопка, действие отмечает работу, повтор ничего не меняет", async () => {
    const { item: w } = await work();
    await signInAs(await makeOperator(), undefined, { mfaVerifiedAt: new Date() });
    const before = await item(w.id);
    expect(before).toContain(t.operator.add);
    expect(primaries(before)).toBe(1);
    expect(await run(setFeaturedAction({ itemId: w.id, featured: true }))).toMatchObject({ ok: true });
    expect(await run(setFeaturedAction({ itemId: w.id, featured: true }))).toMatchObject({ ok: true });
    expect((await db.portfolioItem.findUniqueOrThrow({ where: { id: w.id } })).featured).toBe(true);
    expect(await db.auditEvent.count({ where: { action: "portfolio.featured", entityId: w.id } })).toBe(1);
    const after = await item(w.id);
    expect(after).toContain(t.operator.remove);
    expect(after).toContain(t.featured);
    expect(await feed()).toContain(t.featured);
  });

  it("покупателю подборку вести нельзя", async () => {
    const { item: w } = await work();
    await buyer();
    expect(await run(setFeaturedAction({ itemId: w.id, featured: true }))).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });
});
