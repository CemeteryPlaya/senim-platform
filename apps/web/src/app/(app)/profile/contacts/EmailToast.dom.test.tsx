// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, type Mounted } from "@/kit/test-utils";

const shown = vi.hoisted(() => ({ calls: [] as unknown[][] }));

vi.mock("@/kit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/kit")>()),
  toast: (...args: unknown[]) => {
    shown.calls.push(args);
  },
}));

const { EmailToast } = await import("./EmailToast");

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  shown.calls.length = 0;
});

describe("тост после подтверждения почты", () => {
  it("впервые — «Почта подтверждена», при смене — «Почта изменена»; адрес очищается от ?email=", () => {
    mounted = mount(<EmailToast href="/profile/contacts" kind="verified" />);
    expect(shown.calls[0]?.[0]).toBe(ru.app.profile.contacts.emailVerified);
    expect(ru.app.profile.contacts.emailVerified).toBe("Почта подтверждена");
    mounted.unmount();
    shown.calls.length = 0;
    mounted = mount(<EmailToast href="/profile/contacts" kind="changed" />);
    expect(shown.calls[0]?.[0]).toBe(ru.app.profile.contacts.emailChanged);
    expect(window.location.pathname + window.location.search).toBe("/profile/contacts");
  });
});
