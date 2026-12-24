// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, submit, type Mounted } from "@/kit/test-utils";

const { send, router } = vi.hoisted(() => ({ send: vi.fn(), router: { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() } }));
vi.mock("./actions", () => ({ submitRequestAction: send, saveStepAction: vi.fn(), deleteDraftAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { WizardSend } from "./WizardSend";
import { setUnsaved } from "./wizard-memory";

// Черновик открыт на проверке, а человек уже дополнил пройденный шаг и не нажал «Дальше»: заявка без этой правки не уходит.

const base = { draftId: "r1", like: null, executor: null, index: 4, back: { href: "/requests/new?draft=r1&step=place", label: "Назад" }, direct: null, device: "mobile" as const };
const ROOM = "/requests/new?draft=r1&step=room";

let mounted: Mounted | null = null;
const openAt = (search: string) => {
  window.history.replaceState(null, "", `/requests/new${search}`);
  mounted = mount(<WizardSend base={base} rows={[]} photos={[]} footnote="" />);
};

beforeEach(() => {
  send.mockReturnValue(new Promise(() => undefined));
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe("проверка заявки: недописанный шаг", () => {
  it.each(["?draft=r1", "?draft=r1&step=send"])("%s — открывается он, отправить нельзя", (search) => {
    setUnsaved("r1", "room", true);
    openAt(search);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(ROOM);
    act(() => submit(document.querySelector("form")!));
    expect(send).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenLastCalledWith(ROOM);
  });

  it("всё сохранено — проверка на месте, заявка отправляется", () => {
    setUnsaved("другой", "room", true);
    openAt("?draft=r1");
    expect(router.replace).not.toHaveBeenCalled();
    act(() => submit(document.querySelector("form")!));
    expect(send).toHaveBeenCalledExactlyOnceWith({ requestId: "r1" });
  });
});
