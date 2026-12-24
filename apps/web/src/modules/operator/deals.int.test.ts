import { describe, expect, it } from "vitest";
import { computeSplit } from "@/modules/payments";
import { db } from "@/platform/db";
import { makeClient, makeExecutor, makeOperator } from "../../../test/factories";
import { makeDeal, PRICE } from "../../../test/factories/deal";
import { makeDispute } from "../../../test/factories/operator";
import { getOperatorDeal, listOperatorDeals, searchOperatorDeals } from "./deals";
import { resolveDispute } from "./disputes";
import { dealSearchSchema } from "./schemas";

/** Сделка с известными именами и телефоном сторон. */
async function namedDeal(names: { client: string; master: string }) {
  const client = await makeClient();
  const executor = await makeExecutor();
  await db.user.update({ where: { id: client.id }, data: { fullName: names.client } });
  await db.executorProfile.update({ where: { id: executor.executor.id }, data: { legalName: names.master } });
  const f = await makeDeal({ client, executor });
  const phone = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id }, select: { phone: true } })).phone;
  const { number } = await db.deal.findUniqueOrThrow({ where: { id: f.dealId }, select: { number: true } });
  return { ...f, number, clientPhone: await phone(client.id), masterPhone: await phone(executor.id) };
}

describe("список сделок оператора", () => {
  it("строка несёт цену и имена сторон; отбор — по номеру и по статусу", async () => {
    const operator = await makeOperator();
    const a = await namedDeal({ client: "Асель Нурланова", master: "ИП «Кухни Арман»" });
    const b = await namedDeal({ client: "Данияр Оспанов", master: "ТОО «Шкаф»" });
    await db.deal.update({ where: { id: b.dealId }, data: { status: "CANCELLED" } });

    expect(await listOperatorDeals(operator, { deal: a.number })).toMatchObject([
      { id: a.dealId, priceTiyn: PRICE, clientName: "Асель Нурланова", executorName: "ИП «Кухни Арман»" },
    ]);
    expect((await listOperatorDeals(operator, { status: "CANCELLED" })).map((d) => d.id)).toEqual([b.dealId]);
    expect((await listOperatorDeals(operator)).map((d) => d.id)).toEqual([b.dealId, a.dealId]);
    expect(await listOperatorDeals(operator, { deal: 999_999 })).toEqual([]);
  });

  it("поиск: по части имени любой стороны без учёта регистра, по телефону в любой записи", async () => {
    const operator = await makeOperator();
    const a = await namedDeal({ client: "Асель Нурланова", master: "ИП «Кухни Арман»" });
    await namedDeal({ client: "Данияр Оспанов", master: "ТОО «Шкаф»" });
    const found = async (q: string) => (await searchOperatorDeals(operator, dealSearchSchema.parse({ q }))).map((d) => d.id);

    expect(await found("нурлан")).toEqual([a.dealId]);
    expect(await found("  кухни   арман ")).toEqual([a.dealId]);
    expect(await found(`8${a.clientPhone.slice(2)}`)).toEqual([a.dealId]);
    expect(await found(a.masterPhone.replace(/^\+7(\d{3})(\d{3})/, "+7 ($1) $2 "))).toEqual([a.dealId]);
    expect(await found("Никого Такого")).toEqual([]);
    // Знаки шаблона LIKE — обычные буквы запроса, а не «любая строка».
    expect(await found("%%")).toEqual([]);
  });

  it("поиск по имени: слова в любом порядке, все в одном имени; «е» и «ё» — одна буква", async () => {
    const operator = await makeOperator();
    const a = await namedDeal({ client: "Алёна Семёнова", master: "ИП «Кухни Арман»" });
    await namedDeal({ client: "Алена Оспанова", master: "ТОО «Семенов и сын»" });
    const found = async (q: string) => (await searchOperatorDeals(operator, dealSearchSchema.parse({ q }))).map((d) => d.id);

    for (const q of ["Алёна Семёнова", "Семёнова Алёна", "семенова алена", "АЛЁНА СЕМЕН", "Арман кухни"]) expect(await found(q), q).toEqual([a.dealId]);
    // Слова из имён разных людей — не совпадение.
    expect(await found("Семёнова Арман")).toEqual([]);
  });

  it("поиск по имени: казахские и русские буквы — одно имя, в обе стороны", async () => {
    const operator = await makeOperator();
    const a = await namedDeal({ client: "Нұрлан Қасымов", master: "ИП «Әсем жиһаз»" });
    const b = await namedDeal({ client: "Гулнар Омарова", master: "ТОО «Шкаф»" });
    const found = async (q: string) => (await searchOperatorDeals(operator, dealSearchSchema.parse({ q }))).map((d) => d.id);

    for (const q of ["Нурлан", "нұрлан", "НУРЛАН КАСЫМОВ", "ҚАСЫМОВ", "асем жихаз", "Әсем"]) expect(await found(q), q).toEqual([a.dealId]);
    expect(await found("Гүлнар Омарова")).toEqual([b.dealId]);
  });

  it("спор решён разделом — ждёт банка, в карточке суммы решения, а не оферты; «продолжить работу» — как было", async () => {
    const operator = await makeOperator();
    const split = await makeDispute({ provider: "manual" });
    const kept = await makeDispute();
    const flags = async () => new Map((await listOperatorDeals(operator)).map((d) => [d.id, [d.disputeOpen, d.awaitsBank]]));
    expect(await flags()).toEqual(new Map([[split.dealId, [true, false]], [kept.dealId, [true, false]]]));
    expect(await getOperatorDeal(operator, split.dealId)).toMatchObject({ settlement: null, awaitsBank: false, openDisputeId: split.disputeId });

    const share = PRICE / 4n;
    await resolveDispute(operator, { disputeId: split.disputeId, outcome: "PARTIAL_SPLIT", masterShareTiyn: share, rationale: "Часть работ сделана" });
    await resolveDispute(operator, { disputeId: kept.disputeId, outcome: "CONTINUE", rationale: "Дефект устранён на месте" });

    expect(await flags()).toEqual(new Map([[split.dealId, [false, true]], [kept.dealId, [false, false]]]));
    expect(await getOperatorDeal(operator, split.dealId)).toMatchObject({ settlement: computeSplit(PRICE, share), awaitsBank: true, openDisputeId: null });
    expect(await getOperatorDeal(operator, kept.dealId)).toMatchObject({ settlement: null, awaitsBank: false });
  });

  it("пустой запрос не ищет всё подряд", () => {
    expect(dealSearchSchema.safeParse({ q: " " }).success).toBe(false);
    expect(dealSearchSchema.safeParse({ q: "а" }).success).toBe(false);
  });
});
