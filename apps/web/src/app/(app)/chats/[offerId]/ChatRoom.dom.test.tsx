// @vitest-environment jsdom
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, type Mounted } from "@/kit/test-utils";
import type { ChatRoomModel } from "../_parts/chat-view";
import { ChatRoom, POLL_MS } from "./ChatRoom";

const actions = vi.hoisted(() => ({ loadChatAction: vi.fn(), sendMessageAction: vi.fn(), shareClientPhoneAction: vi.fn(), revokeClientPhoneAction: vi.fn() }));
vi.mock("../actions", () => actions);
vi.mock("../../_upload/actions", () => ({ createUploadAction: vi.fn(), finalizeUploadAction: vi.fn(), discardUploadAction: vi.fn() }));

const initial: ChatRoomModel = { messages: [], canWrite: true, closedReason: null, operatorReason: null, beforeOffer: true, clientPhone: null };

let mounted: Mounted | null = null;
beforeEach(() => {
  // В jsdom нет CSS.supports (поле ввода спрашивает field-sizing): отвечаем «поддерживается», высоту не считаем.
  vi.stubGlobal("CSS", { supports: () => true });
  vi.useFakeTimers();
  sessionStorage.clear();
  actions.loadChatAction.mockReset();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Один тик опроса: таймер и ответ действия. */
async function tick(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(POLL_MS);
    await Promise.resolve();
  });
}

describe("ChatRoom: тихий опрос ленты и устаревшая вкладка", () => {
  it("сервер не знает действие опроса — опрос останавливается, над лентой «Сайт обновился» с «Обновить», без перезагрузки", async () => {
    actions.loadChatAction.mockRejectedValue(new UnrecognizedActionError("Server Action was not found on the server"));
    mounted = mount(<ChatRoom offerId="o1" initial={initial} side="CLIENT" device="mobile" maxLength={2000} maxAttachments={5} />);
    expect(mounted.container.textContent).not.toContain(ru.app.kit.stale.text);

    await tick();
    expect(actions.loadChatAction).toHaveBeenCalledTimes(1);
    expect(mounted.container.textContent).toContain(ru.app.kit.stale.text);
    expect(mounted.container.querySelector('[role="alert"] button')?.textContent).toContain(ru.app.kit.stale.reload);
    // Фоновый путь не перезагружает: метки перезагрузки нет.
    expect(sessionStorage.length).toBe(0);

    await tick();
    await tick();
    expect(actions.loadChatAction).toHaveBeenCalledTimes(1);
  });

  it("обрыв сети — опрос продолжается, плашки нет", async () => {
    actions.loadChatAction.mockRejectedValue(new TypeError("Failed to fetch"));
    mounted = mount(<ChatRoom offerId="o1" initial={initial} side="CLIENT" device="mobile" maxLength={2000} maxAttachments={5} />);
    await tick();
    await tick();
    expect(actions.loadChatAction).toHaveBeenCalledTimes(2);
    expect(mounted.container.textContent).not.toContain(ru.app.kit.stale.text);
  });
});
