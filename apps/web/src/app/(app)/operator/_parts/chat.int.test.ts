import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { sendMessage } from "@/modules/companies";
import { db } from "@/platform/db";
import { makeAdmin, makeClient, makeOperator } from "../../../../../test/factories";
import { freshBrowser } from "../../../../../test/factories/identity";
import { makeDispute } from "../../../../../test/factories/operator";
import { signInAs } from "../../../../../test/factories/session";
import { identityFake } from "../../../../../test/stubs/identity";
import OperatorDealPage from "../deals/[id]/page";
import DisputeCardPage from "../disputes/[id]/page";
import { closeChatAction, reopenChatAction } from "./chat-actions";
import { loadChat } from "./ChatSection";

vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

const t = ru.app.operator.chat;
const m = ru.companies.chat.moderation;

beforeEach(() => freshBrowser());

async function operatorSession() {
  const op = await makeOperator();
  await signInAs(op);
  identityFake.enrollTotp(op.id);
  return op;
}

/** Спор, стороны которого переписывались. */
async function talk() {
  const f = await makeDispute();
  await sendMessage(f.client, f.offerId, "Когда приедете?", []);
  await sendMessage(f.executor, f.offerId, "Завтра утром", []);
  return f;
}

const render = async (page: Promise<unknown>) => renderToStaticMarkup((await page) as ReactElement);
const disputePage = (id: string) => render(DisputeCardPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
const dealPage = (id: string) => render(OperatorDealPage({ params: Promise.resolve({ id }) }));

describe("переписка на карточках спора и сделки", () => {
  it("оператор читает обе стороны; поля ввода нет, есть «Закрыть чат»", async () => {
    const f = await talk();
    await operatorSession();
    for (const html of [await disputePage(f.disputeId), await dealPage(f.dealId)]) {
      expect(html).toContain("Когда приедете?");
      expect(html).toContain("Завтра утром");
      expect(html).toContain(`${t.authors.CLIENT} · `);
      expect(html).toContain(`${t.authors.EXECUTOR} · `);
      expect(html).toContain(m.close);
      expect(html).not.toContain(m.reopen);
    }
  });

  it("закрыть: причина обязательна (ошибка у поля); закрытый чат виден с причиной; второе закрытие — CONFLICT; открыть снова — без причины", async () => {
    const f = await talk();
    const op = await operatorSession();
    const empty = m.reasonRequired(3, 500);
    expect(await closeChatAction({ offerId: f.offerId, reason: " " })).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { reason: [empty] } });
    expect(await closeChatAction({ offerId: f.offerId })).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { reason: [empty] } });

    expect(await closeChatAction({ offerId: f.offerId, reason: "Обмен телефонами" })).toEqual({ ok: true, data: undefined });
    expect(await closeChatAction({ offerId: f.offerId, reason: "Обмен телефонами" })).toMatchObject({ ok: false, code: "CONFLICT" });
    const html = await disputePage(f.disputeId);
    expect(html).toContain(m.closedReason("Обмен телефонами"));
    expect(html).toContain("Завтра утром");
    expect(html).toContain(m.reopen);
    expect(await db.auditEvent.count({ where: { action: "chat.closed", actorId: op.id } })).toBe(1);

    expect(await reopenChatAction({ offerId: f.offerId })).toEqual({ ok: true, data: undefined });
    expect(await dealPage(f.dealId)).not.toContain(m.closedTitle);
  });

  it("права: сторона сделки, чужой покупатель и администратор чат не закрывают и не открывают", async () => {
    const f = await talk();
    for (const user of [f.client, f.executor, await makeClient(), await makeAdmin()]) {
      freshBrowser();
      await signInAs(user);
      expect(await closeChatAction({ offerId: f.offerId, reason: "Обмен телефонами" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
      expect(await reopenChatAction({ offerId: f.offerId })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    }
    expect(await db.offer.findUniqueOrThrow({ where: { id: f.offerId }, select: { chatClosedAt: true } })).toEqual({ chatClosedAt: null });
  });

  it("администратору модуль отказывает — блок пуст, карточка не падает", async () => {
    const f = await talk();
    expect(await loadChat(await makeAdmin(), f.offerId)).toBeNull();
  });
});
