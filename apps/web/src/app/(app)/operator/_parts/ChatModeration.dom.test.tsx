// @vitest-environment jsdom
import { act, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { mount, type Mounted } from "@/kit/test-utils";

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh() {}, push() {} }) }));
vi.mock("./chat-actions", () => ({ closeChatAction: vi.fn(), reopenChatAction: vi.fn() }));
vi.mock("../mfa/actions", () => ({ verifySecondFactorAction: vi.fn() }));

const { ChatModeration } = await import("./ChatModeration");

const LABELS = { close: "Закрыть чат", reason: "Причина", reopen: "Открыть снова" };
const view = (closed: boolean) => <ChatModeration device="desktop" offerId="offer1" closed={closed} labels={LABELS} />;
const inMain = (node: ReactNode) => (
  <main>
    {node}
    <button type="button">Другое</button>
  </main>
);

const show = (at: Mounted, element: ReactElement) => act(() => at.root.render(element));

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

it("чат закрыт или открыт — кнопка сменилась, фокус на новой кнопке, а не в начале страницы", () => {
  mounted = mount(inMain(view(false)));
  mounted.container.querySelector<HTMLButtonElement>("button")?.focus();
  show(mounted, inMain(view(true)));
  expect(document.activeElement?.textContent).toBe(LABELS.reopen);
  show(mounted, inMain(view(false)));
  expect(document.activeElement?.textContent).toContain(LABELS.close);
});

it("первый показ и чужой фокус не трогаются", () => {
  mounted = mount(inMain(view(false)));
  expect(document.activeElement).toBe(document.body);
  const other = [...mounted.container.querySelectorAll<HTMLButtonElement>("button")].at(-1);
  other?.focus();
  show(mounted, inMain(view(true)));
  expect(document.activeElement).toBe(other);
});
