import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { submitReady } from "@/modules/deal-core";
import { db } from "@/platform/db";
import { dealAt, makePhoto } from "../../../../../../../../test/factories/deal";
import { latestDocument, useDocuments } from "../../../../../../../../test/factories/documents";
import { freshBrowser, setEnv } from "../../../../../../../../test/factories/identity";
import { signInAs } from "../../../../../../../../test/factories/session";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop" }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (importActual) => ({ ...(await importActual<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));

const { default: SignPage } = await import("./page");
const { default: DealPage } = await import("../../(card)/page");
const { signByHandAction } = await import("./actions");

// Подпись акта мастером от руки (флаг executorHandSignsAct) на новых компонентах: раньше этот шаг уводил в v1. Флаг
// выключен — мастер подписывает акт только ЭЦП; включён — сначала от руки (тот же signByHandAction, требования подписей —
// из модуля), затем ЭЦП; карточка сделки называет оба шага.

const t = ru.app.deal.sign;
const tm = ru.app.masterSteps.sign;
const now = ru.app.master.deal.now.signAct;

let cleanup: () => Promise<void>;
beforeAll(async () => {
  cleanup = await useDocuments();
});
afterAll(() => cleanup());
beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  h.device = "mobile";
  setEnv({ FEATURE_EXECUTOR_HAND_SIGNS_ACT: "false" });
});

const plain = (out: string) => out.replace(/<[^>]*>/g, " ").replace(/&nbsp;| | /g, " ");
const primaries = (out: string) => out.split("data-primary-action").length - 1;
const sign = async (id: string, docId: string) => renderToStaticMarkup(await SignPage({ params: Promise.resolve({ id, docId }), searchParams: Promise.resolve({}) }));
const card = async (id: string) => renderToStaticMarkup(await DealPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));

/** Работа сдана, мастер на шаге подписи акта. */
async function actForMaster() {
  const f = await dealAt("IN_PROGRESS");
  await submitReady(f.executor, { dealId: f.dealId, photoIds: [await makePhoto(f.executor)], lat: 51.128, lng: 71.430411, accuracyM: 10 });
  const act = await latestDocument(f.dealId, "ACCEPTANCE_ACT");
  await db.user.update({ where: { id: f.executor.id }, data: { emailVerifiedAt: new Date() } });
  await signInAs(f.executor);
  return { f, actId: act.id };
}

describe("подпись акта мастером от руки", () => {
  it("флаг выключен — только ЭЦП, карточка говорит об ЭЦП", async () => {
    const { f, actId } = await actForMaster();
    const out = plain(await sign(f.dealId, actId));
    expect(out).toContain(t.ecp.section);
    expect(out).not.toContain(t.hand.section);
    expect(plain(await card(f.dealId))).toContain(now.body);
  });

  it("флаг включён — экран v2 (не v1): шаг 1 из 2 от руки, «Подпись мастера», одно главное; после подписи — шаг 2 ЭЦП", async () => {
    setEnv({ FEATURE_EXECUTOR_HAND_SIGNS_ACT: "true" });
    const { f, actId } = await actForMaster();
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const html = await sign(f.dealId, actId);
      const out = plain(html);
      expect(html).toContain(`>${tm.title.ACCEPTANCE_ACT}<`);
      expect(out).toContain(t.hand.section);
      expect(out).toContain(t.steps.handFirst);
      expect(html).toContain(tm.padLabel);
      expect(out).toContain(tm.act.meaning);
      expect(primaries(html)).toBe(1);
    }
    const card1 = plain(await card(f.dealId));
    expect(card1).toContain(now.bodyHand);
    expect(card1).not.toContain(now.body);

    expect(await signByHandAction({ dealId: f.dealId, documentId: actId, typedName: "Мастер Тестов" })).toMatchObject({ ok: true });
    expect(await db.handSignature.count({ where: { documentId: actId, party: "EXECUTOR" } })).toBe(1);
    const after = plain(await sign(f.dealId, actId));
    expect(after).toContain(t.ecp.section);
    expect(after).toContain(t.steps.ecpSecond);
    expect(after).not.toContain(t.hand.section);
    // Подпись от руки поставлена — карточка говорит только об ЭЦП.
    const card2 = plain(await card(f.dealId));
    expect(card2).toContain(now.body);
    expect(card2).not.toContain(now.bodyHand);
  });
});
