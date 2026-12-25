import { describe, expect, it } from "vitest";
import { db, transaction } from "@/platform/db";
import { makeExecutor } from "../../../test/factories";
import { makeFurnitureType, makeOfferThread, makeReview } from "../../../test/factories/companies";
import { executorDisplayOf, executorDisplays, publicExecutorView, publicExecutorViews, recalculateRating } from "./index";
import { EXECUTOR_IDENTITY_KEY } from "./identity-mode";

/** Режим «имя показано» (№6): настройка оператора в настройках площадки. */
async function showNames() {
  await db.platformSetting.create({ data: { key: EXECUTOR_IDENTITY_KEY, value: "SHOWN" } });
}

/** Исполнитель с адресом мастерской, телефоном и ИИН/БИН — всё, что не должно утечь в режиме HIDDEN. */
async function makeAddressedExecutor() {
  const executor = await makeExecutor({ legalName: "ТОО «Секретная Мебель»" });
  await db.executorProfile.update({
    where: { id: executor.executor.id },
    data: { city: "Астана", district: "Есильский район", streetAddress: "ул. Потайная, 7" },
  });
  const profile = await db.executorProfile.findUniqueOrThrow({ where: { id: executor.executor.id }, include: { user: true } });
  return { executor, profile };
}

/**
 * Последние 4 символа ИИН/БИН не должны попадать ни в одно поле представления.
 * Поиск по сериализованному JSON даёт ложные совпадения с фрагментами cuid в `id`,
 * поэтому проверяем значения полей, а сам `id` (идентификатор, не ПДн) пропускаем.
 */
function expectNoLast4(view: Record<string, unknown>, last4: string): void {
  for (const [key, value] of Object.entries(view)) {
    if (key === "id") continue;
    expect(JSON.stringify(value), `поле ${key}`).not.toContain(last4);
  }
}

const ALLOWED_KEYS = [
  "id",
  "publicNumber",
  "label",
  "labelGen",
  "labelDat",
  "address",
  "nameShown",
  "segment",
  "ratingAvg",
  "reviewsCount",
  "completedDeals",
  "yearsExperience",
  "measurementTerms",
  "measurementFee",
  "specializations",
].sort();

describe("publicExecutorView", () => {
  it("показывает «Исполнитель №N», сегмент, опыт, условия замера и специализации", async () => {
    const executor = await makeExecutor({ segment: "PREMIUM" });
    const kitchen = await makeFurnitureType({ slug: "kitchen", name: "Кухня" });
    await db.executorProfile.update({
      where: { id: executor.executor.id },
      data: {
        yearsExperience: 7,
        measurementTerms: "FEE_IF_NO_DEAL",
        measurementFee: 10_000,
        specializations: { connect: { id: kitchen.id } },
      },
    });

    const view = await publicExecutorView(executor.executor.id);

    expect(view).toEqual({
      id: executor.executor.id,
      publicNumber: executor.executor.publicNumber,
      label: `Исполнитель №${executor.executor.publicNumber}`,
      labelGen: `Исполнителя №${executor.executor.publicNumber}`,
      labelDat: `Исполнителю №${executor.executor.publicNumber}`,
      address: "Астана",
      nameShown: false,
      segment: "PREMIUM",
      ratingAvg: 0,
      reviewsCount: 0,
      completedDeals: 0,
      yearsExperience: 7,
      measurementTerms: "FEE_IF_NO_DEAL",
      measurementFee: 10_000,
      specializations: [{ slug: "kitchen", name: "Кухня" }],
    });
  });

  it("не раскрывает наименование, район, улицу, ФИО, телефон и ИИН/БИН", async () => {
    const { executor, profile } = await makeAddressedExecutor();

    const view = await publicExecutorView(executor.executor.id);
    const json = JSON.stringify(view);

    expect(Object.keys(view).sort()).toEqual(ALLOWED_KEYS);
    expect(view.address).toBe("Астана");
    expect(json).not.toContain("Секретная Мебель");
    expect(json).not.toContain("Есиль");
    expect(json).not.toContain("Потайная");
    expect(json).not.toContain(profile.user.phone);
    expect(json).not.toContain(profile.user.phone.slice(2));
    expectNoLast4(view, profile.binIinLast4);
    expect(json).not.toContain(profile.binIinEnc);
    expect(json).not.toContain(profile.userId);
    expect(json).not.toContain(profile.user.fullName!);
  });

  it("режим «имя показано»: наименование и город (района и улицы нет, ADR-016); телефон, ФИО владельца и ИИН/БИН — нет", async () => {
    const { executor, profile } = await makeAddressedExecutor();
    await showNames();

    const view = await publicExecutorView(executor.executor.id);
    const json = JSON.stringify(view);

    expect(Object.keys(view).sort()).toEqual(ALLOWED_KEYS);
    expect(view).toMatchObject({
      label: "ТОО «Секретная Мебель»",
      labelGen: "ТОО «Секретная Мебель»",
      address: "Астана",
      nameShown: true,
    });
    expect(json).not.toContain("Есиль");
    expect(json).not.toContain("Потайная");
    expect(json).not.toContain(profile.user.phone);
    expect(json).not.toContain(profile.user.phone.slice(2));
    expectNoLast4(view, profile.binIinLast4);
    expect(json).not.toContain(profile.binIinEnc);
    expect(json).not.toContain(profile.user.fullName!);
  });

  it("executorDisplays: одно решение для всех экранов, по режиму", async () => {
    const { executor } = await makeAddressedExecutor();
    const id = executor.executor.id;

    const hidden = await executorDisplayOf(db, id);
    expect(hidden).toMatchObject({ label: `Исполнитель №${executor.executor.publicNumber}`, address: "Астана" });
    expect(JSON.stringify(hidden)).not.toContain("Есиль");

    await showNames();
    const shown = await executorDisplays(db, [id, id]);
    expect(shown.size).toBe(1);
    expect(shown.get(id)).toMatchObject({ label: "ТОО «Секретная Мебель»", address: "Астана" });
  });

  it("неизвестный исполнитель — NOT_FOUND", async () => {
    await expect(publicExecutorView("nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(executorDisplayOf(db, "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("пакетно: представления по списку id одним запросом", async () => {
    const a = await makeExecutor();
    const b = await makeExecutor();
    const views = await publicExecutorViews([a.executor.id, b.executor.id, a.executor.id]);
    expect(views.size).toBe(2);
    expect(views.get(b.executor.id)?.label).toBe(`Исполнитель №${b.executor.publicNumber}`);
  });
});

describe("завершённые сделки мастера — одно число (executorStats().successful)", () => {
  it("сделка дошла до выплаты, отзыва нет — считается; идущая и отменённая — нет; пакетно — то же число у каждого", async () => {
    const master = await makeExecutor();
    const other = await makeExecutor();
    await makeOfferThread({ executor: master, dealStatus: "SPLIT_PAYOUT" });
    await makeOfferThread({ executor: master, dealStatus: "SPLIT_PAYOUT" });
    await makeOfferThread({ executor: master, dealStatus: "IN_PROGRESS" });
    await makeOfferThread({ executor: master, dealStatus: "CANCELLED" });
    // Столбец профиля обновляется только с отзывом: здесь он отстал, и экран его не читает.
    expect((await db.executorProfile.findUniqueOrThrow({ where: { id: master.executor.id } })).completedDeals).toBe(0);

    expect((await publicExecutorView(master.executor.id)).completedDeals).toBe(2);
    const views = await publicExecutorViews([master.executor.id, other.executor.id]);
    expect([master, other].map((e) => views.get(e.executor.id)?.completedDeals)).toEqual([2, 0]);
  });
});

describe("recalculateRating", () => {
  it("считает средний рейтинг, число отзывов и завершённых сделок", async () => {
    const executor = await makeExecutor();
    await makeReview(executor, 5);
    await makeReview(executor, 4);
    await makeReview(executor, 4);
    await makeOfferThread({ executor, dealStatus: "IN_PROGRESS" });

    await transaction((tx) => recalculateRating(tx, executor.executor.id));

    const view = await publicExecutorView(executor.executor.id);
    expect(view).toMatchObject({ ratingAvg: 4.33, reviewsCount: 3, completedDeals: 3 });
  });

  it("без отзывов — ноль; повторный вызов даёт тот же результат", async () => {
    const executor = await makeExecutor();
    await transaction((tx) => recalculateRating(tx, executor.executor.id));
    await transaction((tx) => recalculateRating(tx, executor.executor.id));
    expect(await publicExecutorView(executor.executor.id)).toMatchObject({ ratingAvg: 0, reviewsCount: 0, completedDeals: 0 });
  });

  it("параллельные отзывы не теряются", async () => {
    const executor = await makeExecutor();
    const [a, b] = await Promise.all([makeOfferThread({ executor, dealStatus: "SPLIT_PAYOUT" }), makeOfferThread({ executor, dealStatus: "SPLIT_PAYOUT" })]);

    await Promise.all(
      [
        [a, 5],
        [b, 3],
      ].map(([thread, rating]) =>
        transaction(async (tx) => {
          const t = thread as typeof a;
          await tx.review.create({ data: { dealId: t.dealId!, executorId: executor.executor.id, authorId: t.client.id, rating: rating as number } });
          await recalculateRating(tx, executor.executor.id);
        }),
      ),
    );

    expect(await publicExecutorView(executor.executor.id)).toMatchObject({ ratingAvg: 4, reviewsCount: 2, completedDeals: 2 });
  });
});
