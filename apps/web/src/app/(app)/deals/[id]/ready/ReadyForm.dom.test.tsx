// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { files as filesTexts } from "@/i18n/ru/files";
import { masterSteps } from "@/i18n/ru/app/master-steps";
import { mount, submit, type Mounted } from "@/kit/test-utils";

const { create, finalize, ready, locate } = vi.hoisted(() => ({ create: vi.fn(), finalize: vi.fn(), ready: vi.fn(), locate: vi.fn() }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/kit", async (original) => ({ ...(await original<typeof import("@/kit")>()), toast }));
vi.mock("./actions", () => ({ submitReadyAction: ready }));
vi.mock("../../../_upload/actions", () => ({ createUploadAction: create, finalizeUploadAction: finalize, discardUploadAction: vi.fn() }));
vi.mock("@/features/upload/transfer", async (original) => ({ ...(await original<object>()), sendToTarget: vi.fn(async () => undefined) }));
vi.mock("@/features/delivery/request-location", async (original) => ({ ...(await original<object>()), requestLocation: locate }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import { ReadyForm } from "./ReadyForm";

const t = masterSteps.ready;
const unfinished = filesTexts.uploader.unfinished;
const refusal = { ok: false, code: "VALIDATION", error: "Файл повреждён" };

let mounted: Mounted | null = null;
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
  // Токен загрузки и id файла — порядковые: видно, какие фото ушли в сдачу.
  let n = 0;
  create.mockImplementation(async () => ({ ok: true, data: { target: {}, token: String((n += 1)) } }));
  finalize.mockImplementation(async ({ token }: { token: string }) => ({ ok: true, data: { id: `f${token}`, url: "/f" } }));
  ready.mockResolvedValue({ ok: true, data: { distanceM: null, withinRadius: null, radiusM: 500 } });
  mounted = mount(<ReadyForm dealId="d1" dealHref="/deals/1" device="mobile" />);
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.resetAllMocks();
});

const container = () => (mounted as Mounted).container;
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));
const alerts = () => [...container().querySelectorAll('[role="alert"]')].map((node) => node.textContent);
async function pick(...names: string[]) {
  const input = container().querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: names.map((name) => new File(["x"], name, { type: "image/gif" })) });
  act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await flush();
}
async function press(label: string) {
  const button = [...container().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.includes(label));
  act(() => button?.click());
  await flush();
}
async function send() {
  submit(container().querySelector("form") as HTMLFormElement);
  await flush();
}
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
/** Нажать кнопку в окне подтверждения; `later` — сколько прошло с его открытия. */
async function answerDialog(label: string, later = 1000) {
  const now = performance.now();
  const clock = vi.spyOn(performance, "now").mockReturnValue(now + later);
  const button = [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label);
  act(() => button?.click());
  await flush();
  clock.mockRestore();
}
const confirm = (later?: number) => answerDialog(t.confirm.confirm, later);

describe("сдача работы: фото, которое не загрузилось", () => {
  it("сдача не уходит, отказ — у фото с фокусом на разделе (и при повторном нажатии)", async () => {
    await pick("a.gif");
    create.mockResolvedValueOnce(refusal);
    await pick("b.gif");
    expect(alerts()).not.toContain(unfinished);

    // На телефоне текст стоит под доком с кнопкой: к нему прокручивается страница.
    const scrolled: (string | null)[] = [];
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this.textContent);
    });
    for (let press = 0; press < 2; press += 1) {
      (document.activeElement as HTMLElement | null)?.blur();
      await send();
      expect(ready).not.toHaveBeenCalled();
      expect(alerts()).toContain(unfinished);
      expect(document.activeElement?.contains(container().querySelector('input[type="file"]'))).toBe(true);
      expect(document.activeElement).not.toBe(document.body);
    }
    expect(scrolled).toEqual([unfinished, unfinished]);
    scroll.mockRestore();
  });

  it("фото ещё грузится — сдача не уходит, просьба подождать; догрузилось — уходит с ним", async () => {
    let answer: (value: unknown) => void = () => {};
    create.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await pick("a.gif");
    await send();
    expect(ready).not.toHaveBeenCalled();
    expect(toast.mock.calls).toEqual([[t.photos.uploading]]);
    expect(alerts()).toEqual([]);

    answer({ ok: true, data: { target: {}, token: "9" } });
    await flush();
    await send();
    await confirm();
    expect(ready).toHaveBeenCalledWith({ dealId: "d1", photoIds: ["f9"] });
  });

  it("единственное фото не загрузилось — не «добавьте фото», а «повторите или уберите»", async () => {
    create.mockResolvedValueOnce(refusal);
    await pick("a.gif");
    await send();
    expect(alerts()).toContain(unfinished);
    expect(alerts()).not.toContain(t.errors.photos);
  });

  it("отказ уходит сам после «Убрать», следующая сдача проходит", async () => {
    await pick("a.gif");
    create.mockResolvedValueOnce(refusal);
    await pick("b.gif");
    await send();
    await press("Убрать: b.gif");
    expect(alerts()).toEqual([]);
    await send();
    await confirm();
    expect(ready).toHaveBeenCalledWith({ dealId: "d1", photoIds: ["f1"] });
  });

  it("отказ уходит сам после удачного «Повторить»; ошибка нового фото до нажатия отказом не считается", async () => {
    create.mockResolvedValueOnce(refusal);
    await pick("a.gif");
    await send();
    await press("Повторить");
    expect(alerts()).toEqual([]);

    create.mockResolvedValueOnce(refusal);
    await pick("b.gif");
    expect(alerts()).toEqual([refusal.error]);
  });
});

describe("сдача необратима — сначала окно", () => {
  it("в окне число фото и место; без подтверждения ничего не уходит, «Вернуться» — форма как была", async () => {
    await pick("a.gif");
    await send();
    expect(dialog()?.textContent).toContain(t.confirm.body(1, false));
    await answerDialog(t.confirm.cancel);
    expect(ready).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("двойное нажатие «Сдать работу»: второе касание попало в окно — сдача не уходит, окно остаётся", async () => {
    await pick("a.gif");
    await send();
    await confirm(0);
    expect(ready).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    await confirm();
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("отказ сервера: окно закрыто, ошибка и фокус — у фото", async () => {
    ready.mockResolvedValue({ ok: false, code: "VALIDATION", error: "Проверьте поля", fieldErrors: { photoIds: [t.errors.photos] } });
    await pick("a.gif");
    await send();
    await confirm();
    expect(dialog()).toBeNull();
    expect(alerts()).toContain(t.errors.photos);
    expect(document.activeElement?.contains(container().querySelector('input[type="file"]'))).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("сдача ждёт место", () => {
  /** Нажать «Отметить место» и «Сдать работу»: место ещё определяется. */
  async function sendWhileLocating() {
    let answer: (fix: { lat: number; lng: number; accuracyM: number }) => void = () => {};
    locate.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await press(t.place.mark);
    await send();
    expect(ready).not.toHaveBeenCalled();
    return async () => {
      answer({ lat: 43.2, lng: 76.9, accuracyM: 10 });
      await flush();
    };
  }

  it("фото, добавленное за это время, попадает в сдачу", async () => {
    await pick("a.gif");
    const located = await sendWhileLocating();
    await pick("b.gif");
    await located();
    expect(dialog()?.textContent).toContain(t.confirm.body(2, true));
    await confirm();
    expect(ready).toHaveBeenCalledWith({ dealId: "d1", photoIds: ["f1", "f2"], lat: 43.2, lng: 76.9, accuracyM: 10 });
  });

  it("убранное не уходит: фото не осталось — отказ", async () => {
    await pick("a.gif");
    const located = await sendWhileLocating();
    await press("Убрать: a.gif");
    await located();
    expect(ready).not.toHaveBeenCalled();
    expect(alerts()).toContain(t.errors.photos);
  });

  it("добавленное не загрузилось — отказ", async () => {
    await pick("a.gif");
    const located = await sendWhileLocating();
    create.mockResolvedValueOnce(refusal);
    await pick("b.gif");
    await located();
    expect(ready).not.toHaveBeenCalled();
    expect(alerts()).toContain(unfinished);
  });
});
