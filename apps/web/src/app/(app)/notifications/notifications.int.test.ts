import { isRedirectError } from "next/dist/client/components/redirect-error";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { hasUnreadAbout, unreadCount, wasNotifiedAbout } from "@/modules/notifications";
import { db } from "@/platform/db";
import { makeClient } from "../../../../test/factories";
import { freshBrowser } from "../../../../test/factories/identity";
import { signInAs } from "../../../../test/factories/session";

const h = vi.hoisted(() => ({ revalidated: [] as unknown[][], user: null as { id: string } | null }));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => h.revalidated.push(args), refresh: vi.fn() }));
vi.mock("next/headers", async () => (await import("../../../../test/factories/identity")).nextHeadersMock);
vi.mock("@/app/(app)/_shell/auth", async (original) => ({
  ...(await original<object>()),
  requireV2User: async () => h.user!,
}));

const { default: NotificationsPage } = await import("./page");
const { markAllReadForm, markReadAboutAction, openNotificationForm } = await import("./actions");

const t = ru.app.chat.notifications;
const primaryCount = (html: string) => html.split("data-primary-action").length - 1;

const notify = (userId: string, over: { title?: string; link?: string | null; readAt?: Date | null } = {}) =>
  db.notification.create({ data: { userId, kind: "test", title: over.title ?? "Новое предложение", body: "Цена и срок", link: over.link ?? null, readAt: over.readAt ?? null } });

const form = (id: string) => {
  const data = new FormData();
  data.set("id", id);
  return data;
};

/** Форма-действие → куда ведёт переход. */
async function redirectOf(run: () => Promise<void>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (e) {
    if (isRedirectError(e)) return e.digest.split(";")[2];
    throw e;
  }
}

async function page(params: Record<string, string> = {}): Promise<string> {
  return renderToStaticMarkup((await NotificationsPage({ searchParams: Promise.resolve(params) })) as ReactElement);
}

beforeEach(() => {
  h.revalidated = [];
  freshBrowser({ "user-agent": "vitest" });
});

describe("уведомления: экран", () => {
  it("пусто — обучающий экран; «Прочитать все» нет; главного действия нет", async () => {
    h.user = await makeClient();
    const html = await page();
    expect(html).toContain(t.emptyTitle);
    expect(html).not.toContain(t.markAll);
    expect(primaryCount(html)).toBe(0);
  });

  it("список: непрочитанное помечено для диктора, «Прочитать все» есть; чужие уведомления не видны; «Назад» и один h1", async () => {
    const me = await makeClient();
    h.user = me;
    await notify(me.id, { title: "Мое непрочитанное" });
    await notify(me.id, { title: "Мое прочитанное", readAt: new Date() });
    await notify((await makeClient()).id, { title: "Чужое" });
    const html = await page();
    expect(html).toContain("Мое непрочитанное");
    expect(html).toContain("Мое прочитанное");
    expect(html).not.toContain("Чужое");
    expect(html).toContain(`${t.unread}: `);
    expect(html.split(`${t.unread}: `).length - 1).toBe(1);
    expect(html).toContain(t.markAll);
    expect(html).toContain('href="/"');
    expect(primaryCount(html)).toBe(0);
    expect(html.split("<h1").length - 1).toBe(1);
  });
});

describe("уведомления: «Прочитать все» не глотает ошибку", () => {
  it("без сессии — не молчание: переход на список с ?error=1; на странице — сообщение", async () => {
    const me = await makeClient();
    await notify(me.id);
    freshBrowser({ "user-agent": "vitest" });
    expect(await redirectOf(() => markAllReadForm())).toBe("/notifications?error=1");
    expect(await unreadCount(me.id)).toBe(1);
    h.user = me;
    const html = await page({ error: "1" });
    expect(html).toContain(t.markAllFailed);
    expect(await page()).not.toContain(t.markAllFailed);
  });

  it("список обёрнут в section с подписью, а не в nav", async () => {
    const me = await makeClient();
    h.user = me;
    await notify(me.id);
    const html = await page();
    expect(html).toContain(`<section aria-label="${t.label}">`);
    expect(html).not.toContain("<nav");
  });
});

describe("уведомления: действия", () => {
  it("открытие отмечает прочитанным и ведёт на экран по ссылке модуля: сделка, заявка, предложение; слой (app) сбрасывается", async () => {
    const me = await makeClient();
    await signInAs(me);
    const cases = [
      { link: "/deals/d1", to: "/deals/d1" },
      { link: "/requests/r1", to: "/requests/r1" },
      { link: "/requests/r1/offers/o1", to: "/requests/r1/offers/o1" },
    ];
    for (const { link, to } of cases) {
      const n = await notify(me.id, { link });
      expect(await redirectOf(() => openNotificationForm(form(n.id)))).toBe(to);
      expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).not.toBeNull();
    }
    expect(h.revalidated).toHaveLength(cases.length);
    expect(h.revalidated[0]).toEqual(["/(app)", "layout"]);
    expect(await unreadCount(me.id)).toBe(0);
  });

  it("уведомление без ссылки или с чужим сайтом ведёт в список; чужое уведомление не открывается и не читается", async () => {
    const me = await makeClient();
    await signInAs(me);
    const plain = await notify(me.id);
    expect(await redirectOf(() => openNotificationForm(form(plain.id)))).toBe("/notifications");
    const foreign = await notify((await makeClient()).id, { link: "/deals/secret" });
    expect(await redirectOf(() => openNotificationForm(form(foreign.id)))).toBe("/notifications");
    expect((await db.notification.findUniqueOrThrow({ where: { id: foreign.id } })).readAt).toBeNull();
  });

  it("«Прочитать все»: все мои прочитаны, чужие нет, счётчик сброшен через слой (app)", async () => {
    const me = await makeClient();
    const other = await makeClient();
    await signInAs(me);
    await notify(me.id);
    await notify(me.id);
    await notify(other.id);
    await markAllReadForm();
    expect(await unreadCount(me.id)).toBe(0);
    expect(await unreadCount(other.id)).toBe(1);
    expect(h.revalidated).toEqual([["/(app)", "layout"]]);
  });
});

describe("уведомления: открыта карточка — её уведомления прочитаны", () => {
  it("гаснут свои об этой заявке и о том, что под ней; о других экранах, похожих адресах и чужие — остаются", async () => {
    const me = await makeClient();
    const other = await makeClient();
    await signInAs(me);
    await notify(me.id, { link: "/requests/r1" });
    await notify(me.id, { link: "/requests/r1/offers/o1" });
    const kept = [await notify(me.id, { link: "/requests/r12" }), await notify(me.id, { link: "/deals/r1" }), await notify(other.id, { link: "/requests/r1" })];
    expect(await hasUnreadAbout(me.id, "/requests/r1")).toBe(true);
    expect((await markReadAboutAction({ path: "/requests/r1" })).ok).toBe(true);
    expect(await hasUnreadAbout(me.id, "/requests/r1")).toBe(false);
    expect(await db.notification.count({ where: { id: { in: kept.map((n) => n.id) }, readAt: null } })).toBe(3);
    expect(h.revalidated).toEqual([["/(app)", "layout"]]);
    // Прочитанное уведомление по-прежнему говорит, что о заявке писали.
    expect(await wasNotifiedAbout(me.id, "/requests/r1")).toBe(true);
    expect(await wasNotifiedAbout(me.id, "/requests/r2")).toBe(false);
  });

  it("не карточка сделки или заявки, без входа — отказ, ничего не прочитано", async () => {
    const me = await makeClient();
    await notify(me.id, { link: "/deals/d1" });
    expect((await markReadAboutAction({ path: "/deals/d1" })).ok).toBe(false);
    await signInAs(me);
    for (const path of ["/deals", "/deals/d1/pay", "//evil.example/x", "/operator/disputes/d1"]) expect((await markReadAboutAction({ path })).ok).toBe(false);
    expect(await unreadCount(me.id)).toBe(1);
  });
});

describe("уведомления: открытие по нажатию на push (GET /notifications/<id>/open)", () => {
  const run = (id: string) =>
    redirectOf(async () => {
      const { GET } = await import("./[id]/open/route");
      await GET(new Request("http://localhost/x"), { params: Promise.resolve({ id }) });
    });

  it("отмечает прочитанным и ведёт по ссылке модуля; счётчик колокольчика сбрасывается", async () => {
    const me = await makeClient();
    h.user = me;
    const n = await notify(me.id, { link: "/deals/d7" });
    expect(await run(n.id)).toBe("/deals/d7");
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).not.toBeNull();
    expect(h.revalidated).toContainEqual(["/(app)", "layout"]);
    // Повтор безопасен: то же место, уже прочитанное остаётся прочитанным.
    expect(await run(n.id)).toBe("/deals/d7");
  });

  it("ссылка модуля — адрес экрана и для сотрудника; ссылка на чужой сайт — список уведомлений; уведомление прочитано", async () => {
    const cases = [
      { role: "OPERATOR", link: "/operator/disputes/d1", target: "/operator/disputes/d1" },
      { role: "CLIENT", link: "//evil.example/x", target: "/notifications" },
    ] as const;
    for (const { role, link, target } of cases) {
      const person = await makeClient();
      // Маршруту нужны только id и роль человека: роль подменяем (уведомление принадлежит этому же человеку).
      h.user = { ...person, role } as typeof h.user;
      const n = await notify(person.id, { link });
      expect(await run(n.id)).toBe(target);
      expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).not.toBeNull();
    }
  });

  it("чужое и несуществующее — на список уведомлений, чужое не помечается", async () => {
    const me = await makeClient();
    h.user = me;
    const other = await notify((await makeClient()).id, { link: "/deals/x" });
    expect(await run(other.id)).toBe("/notifications");
    expect((await db.notification.findUniqueOrThrow({ where: { id: other.id } })).readAt).toBeNull();
    expect(await run("нет-такого")).toBe("/notifications");
  });
});
