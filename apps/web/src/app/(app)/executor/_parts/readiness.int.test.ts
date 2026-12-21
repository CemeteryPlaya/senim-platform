import { beforeEach, describe, expect, it, vi } from "vitest";
import { countOwnPublishedWorks, getOwnProfile } from "@/modules/companies";
import { getOwnKyc, getOwnPayout } from "@/modules/identity";
import { listMyOffers, sendOffer } from "@/modules/requests";
import { db } from "@/platform/db";
import { makeClient } from "../../../../../test/factories";
import { makePortfolioItem } from "../../../../../test/factories/companies";
import { makeExecutorWithTerms, makeFurnitureType, makeOpenRequest, offerInput } from "../../../../../test/factories/requests";
import { readinessInput } from "./readiness";

/** Данные готовности профиля мастера (спека 2026-12-15, §4.5): одно `Promise.all`, сбой чтения — `null` только в его поле. */

vi.mock("@/modules/identity", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/modules/identity")>();
  return { ...mod, getOwnKyc: vi.fn(mod.getOwnKyc), getOwnPayout: vi.fn(mod.getOwnPayout) };
});
vi.mock("@/modules/companies", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/modules/companies")>();
  return { ...mod, getOwnProfile: vi.fn(mod.getOwnProfile), countOwnPublishedWorks: vi.fn(mod.countOwnPublishedWorks) };
});
vi.mock("@/modules/requests", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/modules/requests")>();
  return { ...mod, listMyOffers: vi.fn(mod.listMyOffers) };
});

const fail = () => Promise.reject(new Error("boom"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getOwnKyc).mockResolvedValue({ state: "VERIFIED" } as Awaited<ReturnType<typeof getOwnKyc>>);
});

async function readyMaster() {
  const executor = await makeExecutorWithTerms("COMFORT");
  await db.executorProfile.update({ where: { id: executor.executor.id }, data: { about: "Кухни на заказ", payoutIbanLast4: "1234" } });
  await sendOffer(executor, offerInput(await makeOpenRequest(await makeClient(), { segment: "COMFORT" })));
  // Один справочник типов на обе фабрики: у фабрик заявок и портфолио свои счётчики slug.
  const type = await makeFurnitureType();
  for (let i = 0; i < 3; i += 1) await makePortfolioItem(executor, { furnitureTypeId: type.id });
  return executor;
}

describe("readinessInput", () => {
  it("все чтения удались: документы и счёт, «О себе», опубликованные работы, «назвал цену»", async () => {
    const executor = await readyMaster();
    expect(await readinessInput(executor)).toEqual({ docs: { kyc: "VERIFIED", payoutSet: true }, about: "Кухни на заказ", publishedWorks: 3, offered: true });
  });

  it("новый мастер: ничего не заполнено", async () => {
    vi.mocked(getOwnKyc).mockResolvedValue({ state: "NOT_SUBMITTED" } as Awaited<ReturnType<typeof getOwnKyc>>);
    const executor = await makeExecutorWithTerms("COMFORT");
    await db.executorProfile.update({ where: { id: executor.executor.id }, data: { about: "" } });
    expect(await readinessInput(executor)).toEqual({ docs: { kyc: "NOT_SUBMITTED", payoutSet: false }, about: "", publishedWorks: 0, offered: false });
  });

  it.each([
    ["документы", () => vi.mocked(getOwnKyc).mockImplementationOnce(fail), "docs"],
    ["счёт", () => vi.mocked(getOwnPayout).mockImplementationOnce(fail), "docs"],
    ["профиль", () => vi.mocked(getOwnProfile).mockImplementationOnce(fail), "about"],
    ["портфолио", () => vi.mocked(countOwnPublishedWorks).mockImplementationOnce(fail), "publishedWorks"],
    ["предложения", () => vi.mocked(listMyOffers).mockImplementationOnce(fail), "offered"],
  ] as const)("сбой чтения «%s» — null только в своём поле", async (_name, breakRead, field) => {
    const executor = await readyMaster();
    breakRead();
    const input = await readinessInput(executor);
    expect(input[field]).toBeNull();
    const rest = Object.entries(input).filter(([key]) => key !== field);
    expect(rest.every(([, value]) => value !== null)).toBe(true);
  });

  it("уже начатое чтение предложений берётся, а не повторяется", async () => {
    const executor = await readyMaster();
    vi.mocked(listMyOffers).mockClear();
    const input = await readinessInput(executor, { offers: Promise.resolve([]) });
    expect(input.offered).toBe(false);
    expect(listMyOffers).not.toHaveBeenCalled();
    expect(getOwnKyc).toHaveBeenCalledTimes(1);
    expect(getOwnPayout).toHaveBeenCalledTimes(1);
  });
});
