// @vitest-environment jsdom
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { STALE_RELOAD_KEY } from "@/kit";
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
  actions.sendMessageAction.mockReset();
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

/** Набрать текст в поле сообщения так, как его видит React, и отправить форму; дождаться ответа действия. */
async function sendText(container: HTMLElement, value: string): Promise<void> {
  const field = container.querySelector("textarea");
  if (!field) throw new Error("нет поля сообщения");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    field.form?.requestSubmit();
    await Promise.resolve();
  });
}

/** Плашка «Сайт обновился»: `role="alert"` с этим текстом. */
const staleAlert = (container: HTMLElement) =>
  [...container.querySelectorAll('[role="alert"]')].find((node) => node.textContent?.includes(ru.app.kit.stale.text)) ?? null;

describe("ChatRoom: тихий опрос ленты и устаревшая вкладка", () => {
  it("сервер не знает действие опроса — опрос останавливается, у поля ввода «Сайт обновился» с «Обновить», без перезагрузки", async () => {
    actions.loadChatAction.mockRejectedValue(new UnrecognizedActionError("Server Action was not found on the server"));
    mounted = mount(<ChatRoom offerId="o1" initial={initial} side="CLIENT" device="mobile" maxLength={2000} maxAttachments={5} />);
    expect(mounted.container.textContent).not.toContain(ru.app.kit.stale.text);

    await tick();
    expect(actions.loadChatAction).toHaveBeenCalledTimes(1);
    expect(mounted.container.textContent).toContain(ru.app.kit.stale.text);
    expect(mounted.container.querySelector('[role="alert"] button')?.textContent).toContain(ru.app.kit.stale.reload);
    // Место — слот поля ввода, а не над лентой: на телефоне лента прокручивает страницу и стоит у последнего сообщения,
    // плашку над ней не было бы видно. Плашка — после ленты и перед полем сообщения.
    const alert = staleAlert(mounted.container);
    const log = mounted.container.querySelector('[role="log"]');
    const field = mounted.container.querySelector("textarea");
    expect(alert && log && field).toBeTruthy();
    if (!alert || !log || !field) return;
    expect(log.contains(alert)).toBe(false);
    expect(log.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(alert.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Фоновый путь не перезагружает: метки перезагрузки нет.
    expect(sessionStorage.length).toBe(0);

    await tick();
    await tick();
    expect(actions.loadChatAction).toHaveBeenCalledTimes(1);
  });

  it("после плашки опроса сбой отправки виден под ней, а не скрыт", async () => {
    actions.loadChatAction.mockRejectedValue(new UnrecognizedActionError("Server Action was not found on the server"));
    actions.sendMessageAction.mockRejectedValue(new TypeError("Failed to fetch"));
    mounted = mount(<ChatRoom offerId="o1" initial={initial} side="CLIENT" device="mobile" maxLength={2000} maxAttachments={5} />);
    await tick();
    expect(staleAlert(mounted.container)).not.toBeNull();

    await sendText(mounted.container, "Здравствуйте");
    expect(actions.sendMessageAction).toHaveBeenCalledTimes(1);
    expect(staleAlert(mounted.container)).not.toBeNull();
    expect(mounted.container.textContent).toContain(ru.app.chat.room.sendFailed);
  });

  it("отправка узнала об устаревшей вкладке (перезагрузка была только что) — плашка у поля; следующий сбой отправки тоже виден", async () => {
    sessionStorage.setItem(STALE_RELOAD_KEY, String(Date.now()));
    actions.loadChatAction.mockResolvedValue({ ok: true, data: initial });
    actions.sendMessageAction.mockRejectedValueOnce(new UnrecognizedActionError("Server Action was not found on the server"));
    actions.sendMessageAction.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mounted = mount(<ChatRoom offerId="o1" initial={initial} side="CLIENT" device="mobile" maxLength={2000} maxAttachments={5} />);

    await sendText(mounted.container, "Здравствуйте");
    expect(staleAlert(mounted.container)).not.toBeNull();
    expect(mounted.container.textContent).not.toContain(ru.app.chat.room.sendFailed);

    await sendText(mounted.container, "Здравствуйте");
    expect(actions.sendMessageAction).toHaveBeenCalledTimes(2);
    expect(staleAlert(mounted.container)).not.toBeNull();
    expect(mounted.container.textContent).toContain(ru.app.chat.room.sendFailed);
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

describe("ChatRoom: цель подсказки «buyer-chat»", () => {
  it("поле сообщения — цель chat-input (строка поля и кнопки, внутри неё — само поле); писать нельзя — цели нет", () => {
    mounted = mount(<ChatRoom offerId="o1" initial={initial} side="CLIENT" device="mobile" maxLength={2000} maxAttachments={5} />);
    const targets = mounted.container.querySelectorAll('[data-guide="chat-input"]');
    expect(targets).toHaveLength(1);
    expect(targets[0]?.querySelector("textarea")).not.toBeNull();
    mounted.unmount();
    mounted = mount(<ChatRoom offerId="o1" initial={{ ...initial, canWrite: false, closedReason: "Закрыт" }} side="CLIENT" device="mobile" maxLength={2000} maxAttachments={5} />);
    expect(mounted.container.querySelector('[data-guide="chat-input"]')).toBeNull();
  });
});
