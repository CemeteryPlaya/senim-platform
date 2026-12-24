import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contentTypeOf, isHeic, PHOTO_ACCEPT, sendToTarget, STALL_MS } from "./transfer";

const file = (name: string, type = "") => new File([new Uint8Array(1)], name, { type });

describe("contentTypeOf: тип для подписи цели загрузки", () => {
  it("тип, указанный браузером, главнее расширения", () => {
    expect(contentTypeOf(file("photo.heic", "image/png"))).toBe("image/png");
  });

  it("без типа: HEIC/HEIF и JPEG — по расширению в любом регистре", () => {
    expect(contentTypeOf(file("IMG_1.HEIC"))).toBe("image/heic");
    expect(contentTypeOf(file("img.heif"))).toBe("image/heif");
    expect(contentTypeOf(file("a.JPG"))).toBe("image/jpeg");
    expect(contentTypeOf(file("a.b.jpeg"))).toBe("image/jpeg");
  });

  it("«двоичные данные» вместо типа (Android, Windows без кодека HEIF) — тоже по расширению", () => {
    expect(contentTypeOf(file("IMG_2.HEIC", "application/octet-stream"))).toBe("image/heic");
  });

  it("без типа и с другим расширением или без него — двоичные данные", () => {
    expect(contentTypeOf(file("scan.png"))).toBe("application/octet-stream");
    expect(contentTypeOf(file("noext"))).toBe("application/octet-stream");
  });
});

describe("HEIC в поле загрузки", () => {
  it("выбор файлов пропускает HEIC/HEIF и по типу, и по расширению", () => {
    expect(PHOTO_ACCEPT.split(",")).toEqual(expect.arrayContaining(["image/*", "image/heic", "image/heif", ".heic", ".heif"]));
  });

  it("isHeic — по заявленному типу или расширению", () => {
    expect(isHeic(file("IMG_1.HEIC"))).toBe(true);
    expect(isHeic(file("x", "image/heif"))).toBe(true);
    expect(isHeic(file("x.jpg", "image/jpeg"))).toBe(false);
  });
});

/** Запрос отправки, ходом которого управляет тест. */
class FakeXhr {
  static last: FakeXhr;
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  status = 0;
  sent = false;
  aborted = false;
  constructor() {
    FakeXhr.last = this;
  }
  open() {}
  setRequestHeader() {}
  send() {
    this.sent = true;
  }
  abort() {
    this.aborted = true;
  }
  progress(loaded: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total: 100 });
  }
  answer(status: number) {
    this.status = status;
    this.onload?.();
  }
}

describe("sendToTarget: отправка байтов", () => {
  const target = { kind: "http" as const, method: "PUT" as const, url: "/upload", headers: {} };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Начатая отправка и её итог: «ok», «fail» или ещё ничего. */
  function start(signal = new AbortController().signal) {
    const result: { value: "ok" | "fail" | null; percents: number[] } = { value: null, percents: [] };
    void sendToTarget(target, file("a.jpg"), (percent) => result.percents.push(percent), signal).then(
      () => (result.value = "ok"),
      () => (result.value = "fail"),
    );
    return result;
  }

  it("ход передаётся, ответ 2xx — успех, другой — отказ", async () => {
    const good = start();
    FakeXhr.last.progress(40);
    FakeXhr.last.answer(200);
    await vi.advanceTimersByTimeAsync(0);
    expect(good).toEqual({ value: "ok", percents: [40] });

    const bad = start();
    FakeXhr.last.answer(413);
    await vi.advanceTimersByTimeAsync(0);
    expect(bad.value).toBe("fail");
  });

  it("без хода STALL_MS — отказ, запрос прерван; каждый ход начинает отсчёт заново", async () => {
    const result = start();
    await vi.advanceTimersByTimeAsync(STALL_MS - 1);
    FakeXhr.last.progress(10);
    await vi.advanceTimersByTimeAsync(STALL_MS - 1);
    expect(result.value).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(result.value).toBe("fail");
    expect(FakeXhr.last.aborted).toBe(true);
  });

  it("байты ушли, сервер молчит — тоже отказ", async () => {
    const result = start();
    FakeXhr.last.progress(100);
    await vi.advanceTimersByTimeAsync(STALL_MS);
    expect(result.value).toBe("fail");
  });

  it("прерывание снаружи останавливает запрос и завершает отправку", async () => {
    const abort = new AbortController();
    const result = start(abort.signal);
    abort.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeXhr.last.aborted).toBe(true);
    expect(result.value).toBe("fail");
  });
});
