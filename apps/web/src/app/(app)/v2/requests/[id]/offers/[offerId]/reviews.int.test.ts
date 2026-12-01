import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatDate } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { sendOffer } from "@/modules/requests";
import { db } from "@/platform/db";
import { makeClient, makeExecutor } from "../../../../../../../../test/factories";
import { makeReview } from "../../../../../../../../test/factories/companies";
import { freshBrowser, setEnv } from "../../../../../../../../test/factories/identity";
import { makeOpenRequest, offerInput } from "../../../../../../../../test/factories/requests";
import { signInAs } from "../../../../../../../../test/factories/session";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop", reviews: vi.fn() }));
// Отзывы — настоящее чтение модуля companies (как v1: `listExecutorReviews`), со счётчиком вызовов.
vi.mock("@/modules/companies", async (original) => {
  const real = await original<typeof import("@/modules/companies")>();
  h.reviews.mockImplementation(real.listExecutorReviews);
  return { ...real, listExecutorReviews: h.reviews };
});
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, refresh() {} }),
}));

const { default: OfferPage } = await import("./page");

// Раздел «Отзывы» о мастере на экране предложения (флаг reviews, включён по умолчанию; как раздел v1). Выключен — раздела
// нет; включён — последние отзывы о мастере (оценка, текст, дата), новые выше; пусто — «Отзывов пока нет».

const t = ru.app.offer.reviews;
const render = async (id: string, offerId: string) => renderToStaticMarkup(await OfferPage({ params: Promise.resolve({ id, offerId }) }));
const text = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
const primaries = (out: string) => out.split("data-primary-action").length - 1;

async function offered() {
  const client = await makeClient();
  await db.user.update({ where: { id: client.id }, data: { emailVerifiedAt: new Date() } });
  const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
  const executor = await makeExecutor({ segment: "COMFORT" });
  const { offerId } = await sendOffer(executor, offerInput(requestId, 1_180_000));
  await signInAs(client);
  return { requestId, executor, offerId };
}

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  h.device = "mobile";
  setEnv({ FEATURE_REVIEWS: undefined });
});

describe("отзывы на экране предложения", () => {
  it("флаг выключен — раздела «Отзывы» нет на обоих устройствах", async () => {
    setEnv({ FEATURE_REVIEWS: "false" });
    const { requestId, executor, offerId } = await offered();
    await makeReview(executor, 5, "Сделали в срок, всё ровно");
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const out = await render(requestId, offerId);
      expect(out).not.toContain(`>${t.title}<`);
      expect(out).not.toContain("Сделали в срок");
    }
  });

  it("по умолчанию (флаг включён) — отзывы о мастере новыми выше: оценка, текст, дата; одно главное действие", async () => {
    const { requestId, executor, offerId } = await offered();
    const old = await makeReview(executor, 4, "Немного задержали");
    await db.review.update({ where: { id: old.id }, data: { createdAt: new Date("2026-10-01T10:00:00Z") } });
    const fresh = await makeReview(executor, 5, "Сделали в срок, всё ровно");
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      h.reviews.mockClear();
      const out = await render(requestId, offerId);
      expect(h.reviews).toHaveBeenCalledWith(executor.executor.id);
      expect(out).toContain(`>${t.title}<`);
      const plain = text(out);
      expect(plain).toContain(t.rating(5));
      expect(plain).toContain(t.rating(4));
      expect(plain).toContain(formatDate(fresh.createdAt));
      expect(plain.indexOf("Сделали в срок")).toBeLessThan(plain.indexOf("Немного задержали"));
      expect(primaries(out)).toBeLessThanOrEqual(1);
      expect(plain).not.toMatch(/комисси|эскроу|договор|Защита сделки/i);
    }
  });

  it("отзывов нет — одной строкой «Отзывов пока нет»", async () => {
    const { requestId, offerId } = await offered();
    expect(text(await render(requestId, offerId))).toContain(t.empty);
  });
});
