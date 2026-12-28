import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { count, html } from "@/kit/test-utils";

const h = vi.hoisted(() => ({ user: null as unknown, device: "desktop" as "mobile" | "desktop" }));

// Человек на шаге согласия открывает политику из текста согласия (Review Focus 2): страница открывается, а не уводит на шаг.
vi.mock("@/modules/identity", async (original) => ({
  ...(await original<typeof import("@/modules/identity")>()),
  getCurrentUser: async () => h.user,
  getShellUser: async () => ({ user: h.user, unavailable: false }),
}));
vi.mock("../_shell/role-cookie", () => ({ recallRole: async () => null }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));

const { default: PrivacyPage, metadata } = await import("./page");

const doc = ru.legal.privacy;

async function outcome(): Promise<{ page: string } | { redirect: string }> {
  try {
    return { page: html(await PrivacyPage()) };
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? "";
    if (!digest.startsWith("NEXT_REDIRECT")) throw e;
    return { redirect: digest.split(";")[2] ?? "" };
  }
}

beforeEach(() => {
  h.user = null;
  h.device = "desktop";
});

describe("/privacy", () => {
  it("гость: один h1 с названием, все разделы с якорями и оглавление на компьютере", async () => {
    const res = await outcome();
    expect(res).toHaveProperty("page");
    const out = (res as { page: string }).page;
    expect(count(out, "<h1")).toBe(1);
    expect(out).toContain(`>${doc.title}</h1>`);
    expect(out).toContain(ru.legal.view.edition(doc.version));
    for (const s of doc.sections) {
      expect(out).toContain(`<h2 id="${s.id}"`);
      expect(out).toContain(`>${s.heading}</h2>`);
      expect(out).toContain(`href="/privacy#${s.id}"`);
    }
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
