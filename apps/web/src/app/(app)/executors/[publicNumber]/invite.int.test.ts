import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ru } from "@/i18n/ru";
import { inviteExecutor } from "@/modules/requests";
import { db } from "@/platform/db";
import { makeClient, makeExecutor } from "../../../../../test/factories";
import { freshBrowser } from "../../../../../test/factories/identity";
import { makeOpenRequest } from "../../../../../test/factories/requests";
import { signInAs } from "../../../../../test/factories/session";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop" }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);
// Клиентские кнопки берут роутер приложения; в статическом рендере его нет.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh() {}, push() {} }) }));

const { default: ExecutorPage } = await import("./page");

const t = ru.app.guest.executor;
const i = t.invite;

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  h.device = "mobile";
});

const render = async (publicNumber: number, search: Record<string, string> = {}) =>
  renderToStaticMarkup(await ExecutorPage({ params: Promise.resolve({ publicNumber: String(publicNumber) }), searchParams: Promise.resolve(search) }));
const count = (out: string, needle: string) => out.split(needle).length - 1;
/** Подписи главных действий (кнопка или ссылка с data-primary-action). */
const primaries = (out: string) => [...out.matchAll(/<(?:a|button) [^>]*data-primary-action[^>]*>([\s\S]*?)<\/(?:a|button)>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));

async function buyer() {
  const client = await makeClient("Сапаров Ерлан Ержанович");
  await db.user.update({ where: { id: client.id }, data: { emailVerifiedAt: new Date() } });
  return client;
}

async function request(client: Awaited<ReturnType<typeof buyer>>, segment: "ECONOMY" | "COMFORT" = "COMFORT") {
  const id = await makeOpenRequest(client, { segment });
  const { number } = await db.request.findUniqueOrThrow({ where: { id }, select: { number: true } });
  return { id, number };
}

describe("страница мастера: приглашение к заказу", () => {
  it.each(["mobile", "desktop"] as const)("%s: заказ из адреса, тот же уровень — только «Пригласить к заказу №N», второй кнопки «Предложить заказ» нет", async (device) => {
    h.device = device;
    const client = await buyer();
    const master = await makeExecutor({ segment: "COMFORT" });
    const { id, number } = await request(client);
    await signInAs(client);
    const out = await render(master.executor.publicNumber, { request: id });
    expect(primaries(out)).toEqual([i.action(number)]);
    expect(out).not.toContain(t.action);
    expect(count(out, "<h1")).toBe(1);
    expect(out).toContain(`href="/executors?request=${id}"`);
  });

  it.each(["mobile", "desktop"] as const)("%s: мастер из другого города — предупреждение один раз, кнопка приглашения на месте; из того же — без него", async (device) => {
    h.device = device;
    const client = await buyer();
    const master = await makeExecutor({ segment: "COMFORT" });
    const { id, number } = await request(client);
    await signInAs(client);
    const doubt = ru.app.requests.wizard.place.toAll;
    expect(await render(master.executor.publicNumber, { request: id })).not.toContain(doubt.advice);
    await db.request.update({ where: { id }, data: { city: "Караганда" } });
    const out = await render(master.executor.publicNumber, { request: id });
    expect(count(out, `${doubt.otherCity("Астана")} ${doubt.advice}`)).toBe(1);
    expect(primaries(out)).toEqual([i.action(number)]);
  });

  it("приглашение уже отправлено — «Приглашение отправлено», кнопки приглашения нет, главное — «К заявке», а не новая заявка", async () => {
    const client = await buyer();
    const master = await makeExecutor({ segment: "COMFORT" });
    const { id, number } = await request(client);
    await inviteExecutor(client, { requestId: id, publicNumber: master.executor.publicNumber });
    await signInAs(client);
    const out = await render(master.executor.publicNumber, { request: id });
    expect(out).toContain(i.sent(number));
    expect(out).not.toContain(i.action(number));
    expect(out).not.toContain(t.action);
    expect(primaries(out)).toEqual([t.toRequest]);
    expect(out).toContain(`href="/requests/${id}"`);
  });

  it("мастер другого уровня — названы оба уровня, без кнопки приглашения, главное — «К заявке»", async () => {
    const client = await buyer();
    const master = await makeExecutor({ segment: "PREMIUM" });
    const { id } = await request(client);
    await signInAs(client);
    const out = await render(master.executor.publicNumber, { request: id });
    expect(out).toContain("Делает мебель уровня «Премиум», а в заявке — «Комфорт»");
    expect(out).not.toContain("Пригласить к заказу");
    expect(primaries(out)).toEqual([t.toRequest]);
  });

  it.each(["mobile", "desktop"] as const)("%s: пришли из предложения — «Назад: Предложение» и одна кнопка «К предложению»", async (device) => {
    h.device = device;
    const client = await buyer();
    const master = await makeExecutor({ segment: "COMFORT" });
    const { id } = await request(client);
    const offer = await db.offer.create({ data: { requestId: id, executorId: master.executor.id, priceTiyn: 30_000_000n, durationDays: 20, warrantyMonths: 12, measurementTerms: "FREE" } });
    await signInAs(client);
    const out = await render(master.executor.publicNumber, { request: id, offer: offer.id });
    expect(primaries(out)).toEqual([i.toOffer]);
    expect(out).toContain(`href="/requests/${id}/offers/${offer.id}"`);
    expect(out).toContain(t.backToOffer);
    expect(out).not.toContain(t.action);
    expect(out).not.toContain("Пригласить к заказу");

    // Без номера предложения «Назад» — в список для заявки, но приглашать того, кто уже ответил, не предлагаем.
    const fromList = await render(master.executor.publicNumber, { request: id });
    expect(primaries(fromList)).toEqual([i.toOffer]);
    expect(fromList).toContain(`href="/executors?request=${id}"`);
    // И в выборе заказа этой заявки нет: приглашать больше некуда.
    expect(primaries(await render(master.executor.publicNumber))).toEqual([t.action]);
  });

  it("чужое предложение в адресе — обычный вид: ни ссылки на него, ни «К предложению»", async () => {
    const owner = await buyer();
    const other = await buyer();
    const master = await makeExecutor({ segment: "COMFORT" });
    const { id } = await request(owner);
    const offer = await db.offer.create({ data: { requestId: id, executorId: master.executor.id, priceTiyn: 30_000_000n, durationDays: 20, warrantyMonths: 12, measurementTerms: "FREE" } });
    for (const who of [other, null]) {
      freshBrowser({ "user-agent": "vitest" });
      if (who) await signInAs(who);
      const out = await render(master.executor.publicNumber, { request: id, offer: offer.id });
      expect(out).not.toContain("/offers/");
      expect(out).not.toContain(i.toOffer);
      expect(primaries(out)).toEqual([t.action]);
    }
  });

  it("пришли из каталога — «Назад» в каталог с тем же отбором; посторонний адрес в параметрах не проходит", async () => {
    const master = await makeExecutor({ segment: "COMFORT" });
    const out = await render(master.executor.publicNumber, { from: "catalog", type: "kitchen", price: "300-700", page: "2", style: "https://evil.example" });
    expect(out).toContain('href="/catalog?type=kitchen&amp;price=300-700&amp;page=2"');
    expect(out).toContain(ru.app.guest.catalog.title);
    expect(out).not.toContain("evil");
  });

  it("без заказа в адресе, но есть подходящий свой заказ — кнопка с выбором в шторке; один главный", async () => {
    const client = await buyer();
    const master = await makeExecutor({ segment: "COMFORT" });
    await request(client);
    await signInAs(client);
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const out = await render(master.executor.publicNumber);
      expect(primaries(out)).toEqual([i.pick]);
      expect(out).toContain(t.action);
      expect(out).toContain('href="/executors"');
    }
  });

  it("чужой заказ в адресе — как без заказа; нет подходящих заказов — приглашения нет", async () => {
    const owner = await buyer();
    const other = await buyer();
    const master = await makeExecutor({ segment: "COMFORT" });
    const foreign = await request(owner);
    await signInAs(other);
    const out = await render(master.executor.publicNumber, { request: foreign.id });
    expect(out).not.toContain("Пригласить к заказу");
    expect(out).not.toContain("Делает мебель");
    expect(primaries(out)).toEqual([t.action]);
  });

  it("гость и мастер: приглашения нет, «Предложить заказ» как раньше", async () => {
    const client = await buyer();
    const master = await makeExecutor({ segment: "COMFORT" });
    const { id } = await request(client);
    for (const who of [null, await makeExecutor({ segment: "COMFORT" })]) {
      freshBrowser({ "user-agent": "vitest" });
      if (who) {
        await db.user.update({ where: { id: who.id }, data: { emailVerifiedAt: new Date() } });
        await signInAs(who);
      }
      const out = await render(master.executor.publicNumber, { request: id });
      expect(out).not.toContain("Пригласить к заказу");
      expect(out).not.toContain("Делает мебель");
      expect(primaries(out)).toEqual([t.action]);
    }
  });
});
