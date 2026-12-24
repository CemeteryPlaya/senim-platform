// @vitest-environment jsdom
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { files as filesTexts } from "@/i18n/ru/files";
import { STALL_MS } from "@/features/upload/transfer";
import { mount, type Mounted } from "@/kit/test-utils";

const { create, finalize, discard, send } = vi.hoisted(() => ({ create: vi.fn(), finalize: vi.fn(), discard: vi.fn(), send: vi.fn() }));
vi.mock("./actions", () => ({ createUploadAction: create, finalizeUploadAction: finalize, discardUploadAction: discard }));
vi.mock("@/features/upload/transfer", async (original) => ({ ...(await original<object>()), sendToTarget: send }));

import { usePhotoUploads, type PhotoUploads } from "./usePhotoUploads";

/** Отправка байтов, которую завершает тест; прерывание отклоняет её, как в настоящей. */
type Transfer = { name: string; ok: () => void; fail: () => void; signal: AbortSignal };
let transfers: Transfer[] = [];
let uploads: PhotoUploads;
let mounted: Mounted | null = null;

const ready = vi.fn();
function Probe({ saved = [] }: { saved?: { id: string; src: string }[] }) {
  const value = usePhotoUploads("DELIVERY", saved, (n) => `Фото ${n}`, ready);
  useEffect(() => {
    uploads = value;
  });
  return null;
}

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));
const photo = (name: string) => new File(["x"], name, { type: "image/gif" });
async function add(...names: string[]) {
  act(() => uploads.add(names.map(photo)));
  await flush();
}
const idOf = (name: string) => uploads.items.find((i) => i.name === name)?.id ?? "";
const states = () => uploads.items.map((i) => `${i.name}:${i.state}`);
const transferOf = (name: string) => transfers.findLast((t) => t.name === name) as Transfer;

beforeEach(() => {
  transfers = [];
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
  let n = 0;
  create.mockImplementation(async () => ({ ok: true, data: { target: { kind: "http" }, token: `token-${(n += 1)}` } }));
  finalize.mockImplementation(async ({ token }: { token: string }) => ({ ok: true, data: { id: `file-${token}`, url: "/f" } }));
  send.mockImplementation(
    (_target: unknown, file: File, _progress: unknown, signal: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        transfers.push({ name: file.name, ok: resolve, fail: () => reject(new Error("network")), signal });
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
  mounted = mount(<Probe />);
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.resetAllMocks();
});

describe("usePhotoUploads: сервер не отвечает", () => {
  const never = () => new Promise<never>(() => {});
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  async function pick(...names: string[]) {
    act(() => uploads.add(names.map(photo)));
    await wait(0);
  }

  it("нет ответа до отправки байтов — отказ через STALL_MS, «Повторить» работает", async () => {
    create.mockImplementationOnce(never);
    await pick("a");
    await wait(STALL_MS - 1);
    expect(states()).toEqual(["a:uploading"]);
    await wait(1);
    expect(uploads.items[0]).toMatchObject({ state: "error", error: filesTexts.uploader.failed });

    act(() => uploads.retry(idOf("a")));
    await wait(0);
    transferOf("a").ok();
    await wait(0);
    expect(states()).toEqual(["a:done"]);
  });

  it("нет ответа после отправки байтов — отказ; поздний ответ удаляет файл и фото не меняет", async () => {
    let answer: (value: unknown) => void = () => {};
    finalize.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await pick("a");
    transferOf("a").ok();
    await wait(STALL_MS);
    expect(states()).toEqual(["a:error"]);

    answer({ ok: true, data: { id: "late", url: "/f" } });
    await wait(0);
    expect(discard).toHaveBeenCalledWith({ fileId: "late" });
    expect(states()).toEqual(["a:error"]);
    expect(ready).not.toHaveBeenCalled();
  });

  it("«Убрать» зависшие освобождает места: следующее фото грузится сразу", async () => {
    create.mockImplementationOnce(never).mockImplementationOnce(never);
    await pick("a", "b", "c");
    expect(transfers).toEqual([]);
    act(() => uploads.remove(idOf("a")));
    act(() => uploads.remove(idOf("b")));
    await wait(0);
    expect(transfers.map((t) => t.name)).toEqual(["c"]);
    expect(states()).toEqual(["c:uploading"]);
  });
});

describe("usePhotoUploads: очередь, отказ, «Убрать»", () => {
  it("грузятся две сразу, остальные ждут как загружающиеся; ошибка освобождает место", async () => {
    await add("a", "b", "c", "d");
    expect(transfers.map((t) => t.name)).toEqual(["a", "b"]);
    expect(uploads.blocked).toBe("uploading");
    transferOf("a").fail();
    await flush();
    expect(transfers.map((t) => t.name)).toEqual(["a", "b", "c"]);
    expect(states()).toEqual(["a:error", "b:uploading", "c:uploading", "d:uploading"]);
    transferOf("b").ok();
    transferOf("c").ok();
    await flush();
    transferOf("d").ok();
    await flush();
    expect(uploads.blocked).toBe("failed");
    expect(uploads.fileIds).toHaveLength(3);

    act(() => uploads.retry(idOf("a")));
    await flush();
    transferOf("a").ok();
    await flush();
    expect(uploads.blocked).toBeNull();
    expect(uploads.fileIds).toHaveLength(4);
  });

  it("убранное до своей очереди не расходует предел файлов", async () => {
    await add("a", "b", "c");
    act(() => uploads.remove(idOf("c")));
    transferOf("a").ok();
    transferOf("b").ok();
    await flush();
    expect(create).toHaveBeenCalledTimes(2);
    expect(uploads.blocked).toBeNull();
  });

  it("«Убрать» прерывает отправку без ошибки, место занимает следующее", async () => {
    await add("a", "b", "c");
    const { signal } = transferOf("a");
    act(() => uploads.remove(idOf("a")));
    await flush();
    expect(signal.aborted).toBe(true);
    expect(states()).toEqual(["b:uploading", "c:uploading"]);
    expect(transfers.map((t) => t.name)).toEqual(["a", "b", "c"]);
    expect(finalize).not.toHaveBeenCalled();
  });

  it("убрали, пока сервер сохранял: файл удаляется и в форму не попадает", async () => {
    let answer: (value: unknown) => void = () => {};
    finalize.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await add("a");
    transferOf("a").ok();
    await flush();
    act(() => uploads.remove(idOf("a")));
    answer({ ok: true, data: { id: "late", url: "/f" } });
    await flush();
    expect(discard).toHaveBeenCalledWith({ fileId: "late" });
    expect(uploads.items).toEqual([]);
  });

  it("сбой удаления на сервере не виден и страницу не роняет", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    discard.mockRejectedValue(new Error("network"));
    await add("a");
    transferOf("a").ok();
    await flush();
    act(() => uploads.remove(idOf("a")));
    await flush();
    expect(discard).toHaveBeenCalledTimes(1);
    expect(uploads.items).toEqual([]);
  });

  it("уход с экрана: отправка прервана, ждущие не начинаются", async () => {
    await add("a", "b", "c");
    mounted?.unmount();
    mounted = null;
    await flush();
    expect(transfers.map((t) => t.signal.aborted)).toEqual([true, true]);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("готовый файл отдаётся с адресом сервера, а не blob:, с именем и временем загрузки", async () => {
    await add("a.jpg");
    transferOf("a.jpg").ok();
    await flush();
    expect(ready).toHaveBeenCalledTimes(1);
    const file = ready.mock.calls[0][0];
    expect(file).toEqual({ id: uploads.fileIds[0], name: "a.jpg", url: "/f", at: expect.any(Number) });
    expect(Math.abs(Date.now() - file.at)).toBeLessThan(60_000);
  });

  it("восстановление: без повторов, имя на месте; «Убрать» удаляет восстановленный файл на сервере, сохранённый — нет", async () => {
    mounted?.unmount();
    mounted = mount(<Probe saved={[{ id: "f1", src: "/fresh" }]} />);
    const files = [
      { id: "f1", name: "старое имя", url: "/old", at: 1 },
      { id: "f2", name: "план.pdf", url: "/2", at: 1 },
    ];
    act(() => uploads.restore(files, []));
    act(() => uploads.restore(files, []));
    expect(uploads.items.map((i) => [i.id, i.name, i.previewUrl])).toEqual([
      ["f1", "Фото 1", "/fresh"],
      ["f2", "план.pdf", "/2"],
    ]);
    act(() => uploads.remove("f1"));
    expect(discard).not.toHaveBeenCalled();
    act(() => uploads.remove("f2"));
    expect(discard).toHaveBeenCalledWith({ fileId: "f2" });
    expect(uploads.fileIds).toEqual([]);
  });

  it("сбой отправки — понятный текст у фото", async () => {
    await add("a");
    transferOf("a").fail();
    await flush();
    expect(uploads.items[0]?.error).toBe(filesTexts.uploader.failed);
  });
});
