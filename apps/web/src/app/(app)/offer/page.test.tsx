import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { count, html } from "@/kit/test-utils";

const h = vi.hoisted(() => ({ user: null as unknown, device: "desktop" as "mobile" | "desktop" }));

// Вошедший с непройденным согласием (Review Focus 2): страница не должна уводить его на шаг согласия.
vi.mock("@/modules/identity", async (original) => ({
  ...(await original<typeof import("@/modules/identity")>()),
  getCurrentUser: async () => h.user,
  getShellUser: async () => ({ user: h.user, unavailable: false }),
}));
vi.mock("../_shell/role-cookie", () => ({ recallRole: async () => null }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));

const { default: OfferPage, metadata } = await import("./page");

const doc = ru.legal.offer;

/** Страница или адрес переадресации (redirect бросает NEXT_REDIRECT). */
async function outcome(): Promise<{ page: string } | { redirect: string }> {
  try {
    return { page: html(await OfferPage()) };
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? "";
    if (!digest.startsWith("NEXT_REDIRECT")) throw e;
    return { redirect: digest.split(";")[2] ?? "" };
  }
}

const render = async () => {
  const res = await outcome();
  if (!("page" in res)) throw new Error(`переадресация на ${res.redirect}`);
  return res.page;
};

beforeEach(() => {
  h.user = null;
  h.device = "desktop";
});

describe("/offer", () => {
  it("гость: один h1 с названием, «Назад», все разделы с якорями и оглавление на компьютере", async () => {
    const out = await render();
    expect(count(out, "<h1")).toBe(1);
    expect(out).toContain(`>${doc.title}</h1>`);
    expect(out).toContain(ru.legal.view.backLabel);
    // Дата и номер редакции — из версии этого документа: п. 14.1 обещает публикацию «с датой редакции».
    expect(out).toContain(ru.legal.view.edition(doc.version));
    for (const s of doc.sections) {
      expect(out).toContain(`<h2 id="${s.id}"`);
      expect(out).toContain(`>${s.heading}</h2>`);
      expect(out).toContain(`href="/offer#${s.id}"`);
    }
  });

  it("телефон: разделы есть, оглавления нет", async () => {
    h.device = "mobile";
    const out = await render();
    for (const s of doc.sections) expect(out).toContain(`>${s.heading}</h2>`);
    expect(out).not.toContain(`href="/offer#`);
  });

  it("вошедший с непройденным согласием — страница открывается, без перехода на шаг согласия", async () => {
    h.user = { id: "u1", role: "CLIENT", roles: ["CLIENT"], executor: null, fullName: null, iinLast4: null, emailVerified: false, mfa: { required: false, verifiedAt: null }, consents: [], consentRevocationOpen: false };
    expect(await outcome()).toHaveProperty("page");
  });

  it("заголовок вкладки и индексация", () => {
    expect(metadata.title).toBe(doc.title);
    expect(metadata.robots).toEqual({ index: true, follow: true });
  });
});
