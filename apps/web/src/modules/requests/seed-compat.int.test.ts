import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedStand } from "@/seed/seed";
import { db } from "@/platform/db";
import { useSeedStorage } from "../../../test/factories/documents";
import { requestDetailsSchema } from "./schema";
import { getClientRequest, getIncomingRequest, listIncomingRequests, listMyRequests, listOffers } from "./index";

/** Данные сида читаются сервисом requests без поправок: формат details и состояния совпадают. */
let cleanup: () => Promise<void>;
beforeAll(async () => {
  cleanup = await useSeedStorage();
});
afterAll(async () => {
  await cleanup();
});

describe("совместимость с данными сида", () => {
  it("каждая заявка сида проходит схему details, а экраны заказчика и исполнителя их читают", { timeout: 120_000 }, async () => {
    await seedStand(db);

    const requests = await db.request.findMany({ include: { client: true } });
    for (const r of requests) {
      expect(requestDetailsSchema.safeParse(r.details).success, `заявка №${r.number}`).toBe(true);
    }

    const tender = requests.find((r) => r.status === "OPEN" && r.mode === "TENDER" && r.segment === "COMFORT")!;
    const client = { id: tender.clientId, role: "CLIENT" as const, roles: tender.client.roles, phone: tender.client.phone, fullName: null, displayName: null, iinLast4: null, emailVerified: false, executor: null, mfa: { required: false, verifiedAt: null }, consents: [], consentRevocationOpen: false };
    expect((await listMyRequests(client)).length).toBeGreaterThan(0);
    await expect(getClientRequest(client, tender.id)).resolves.toMatchObject({ status: "OPEN" });
    expect((await listOffers(client, { requestId: tender.id, sort: "rating" })).length).toBeGreaterThan(0);

    // Исполнитель сида того же уровня, ещё не откликнувшийся на тендер (фабрики делят с сидом диапазон телефонов).
    const profile = await db.executorProfile.findFirstOrThrow({
      where: { status: "APPROVED", segment: "COMFORT", offers: { none: { requestId: tender.id } } },
      include: { user: true },
    });
    const executor = {
      id: profile.userId,
      role: "EXECUTOR" as const,
      roles: profile.user.roles,
      phone: profile.user.phone,
      fullName: null,
      displayName: null,
      iinLast4: null,
      emailVerified: false,
      executor: { id: profile.id, publicNumber: profile.publicNumber, status: profile.status },
      mfa: { required: false, verifiedAt: null },
      consents: [],
      consentRevocationOpen: false,
    };
    expect((await listIncomingRequests(executor)).map((r) => r.id)).toContain(tender.id);
    await expect(getIncomingRequest(executor, tender.id)).resolves.toMatchObject({ address: null, canOffer: true });
  });
});
