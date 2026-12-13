import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { listStaleRequests } from "@/modules/operator";
import { db } from "@/platform/db";
import { makeClient, makeOperator } from "../../../../test/factories";
import { dealAt } from "../../../../test/factories/deal";
import { freshBrowser } from "../../../../test/factories/identity";
import { makeDispute, makeRequest } from "../../../../test/factories/operator";
import { signInAs } from "../../../../test/factories/session";
import { identityFake } from "../../../../test/stubs/identity";
import DisputeCardPage from "./disputes/[id]/page";
import OperatorDealPage from "./deals/[id]/page";
import StaleRequestsPage from "./requests/page";

vi.mock("next/headers", async () => (await import("../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

const NOT_SET = ru.operator.nameNotSet;

beforeEach(() => freshBrowser());
afterEach(() => vi.clearAllMocks());

const render = async (page: Promise<unknown>) => renderToStaticMarkup((await page) as ReactElement);

async function operatorSession() {
  const op = await makeOperator();
  await signInAs(op);
  identityFake.enrollTotp(op.id);
  return op;
}

/** У заказчика убраны ФИО и ИИН, как у новичка после шага имени: остаётся имя для обращения (или ничего). */
async function withoutFullName(userId: string, displayName: string | null) {
  await db.user.update({ where: { id: userId }, data: { fullName: null, displayName } });
}

describe("оператор видит человека: ФИО, затем имя для обращения, затем «не указано»", () => {
  it("заявки без откликов: выборка отдаёт имя, таблица показывает его вместо пустой ячейки", async () => {
    const named = await makeClient("Сапаров Ерлан");
    const onlyName = await makeClient({ identity: false, displayName: "Айгерим" });
    const nobody = await makeClient({ identity: false });
    for (const c of [named, onlyName, nobody]) await makeRequest({ publishedHoursAgo: 30, clientId: c.id });
    const op = await operatorSession();

    const rows = await listStaleRequests(op, { hours: 24 });
    expect(rows.map((r) => [r.client.fullName, r.client.displayName]).sort()).toEqual(
      [
        ["Сапаров Ерлан", null],
        [null, "Айгерим"],
        [null, null],
      ].sort(),
    );
    const html = await render(StaleRequestsPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Сапаров Ерлан");
    expect(html).toContain("Айгерим");
    expect(html).toContain(NOT_SET);
  });

  it("карточка сделки: покупатель без ФИО — по имени для обращения, совсем без имени — «не указано»", async () => {
    const f = await dealAt("SIGNED");
    await withoutFullName(f.client.id, "Айгерим");
    await operatorSession();
    const card = () => render(OperatorDealPage({ params: Promise.resolve({ id: f.dealId }) }));
    expect(await card()).toContain("Айгерим");
    await withoutFullName(f.client.id, null);
    expect(await card()).toContain(NOT_SET);
  });

  it("карточка спора: покупатель без ФИО — по имени для обращения, совсем без имени — «не указано»", async () => {
    const f = await makeDispute();
    await withoutFullName(f.client.id, "Айгерим");
    await operatorSession();
    const card = () => render(DisputeCardPage({ params: Promise.resolve({ id: f.disputeId }), searchParams: Promise.resolve({}) }));
    expect(await card()).toContain("Айгерим");
    await withoutFullName(f.client.id, null);
    expect(await card()).toContain(NOT_SET);
  });
});
