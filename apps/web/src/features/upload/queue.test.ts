import { describe, expect, it } from "vitest";
import { createUploadQueue } from "./queue";

/** Загрузка, которую завершает тест. */
function job() {
  let finish = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  const state = { started: false, aborted: false, finish: () => finish() };
  const run = (signal: AbortSignal) => {
    state.started = true;
    signal.addEventListener("abort", () => (state.aborted = true));
    return done;
  };
  return { state, run };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("очередь загрузок", () => {
  it("две сразу, следующая — когда освободилось место, по порядку", async () => {
    const queue = createUploadQueue(2);
    const [a, b, c, d] = [job(), job(), job(), job()];
    for (const [id, j] of Object.entries({ a, b, c, d })) queue.push(id, j.run);
    expect([a, b, c, d].map((j) => j.state.started)).toEqual([true, true, false, false]);
    b.state.finish();
    await settle();
    expect([a, b, c, d].map((j) => j.state.started)).toEqual([true, true, true, false]);
  });

  it("снятая до начала не запускается, снятая на ходу — прерывается", async () => {
    const queue = createUploadQueue(1);
    const [a, b, c] = [job(), job(), job()];
    for (const [id, j] of Object.entries({ a, b, c })) queue.push(id, j.run);
    queue.cancel("b");
    queue.cancel("a");
    expect(a.state.aborted).toBe(true);
    a.state.finish();
    await settle();
    expect([b.state.started, c.state.started]).toEqual([false, true]);
  });

  it("снять всё: идущие прерваны, ждущие не начнутся", async () => {
    const queue = createUploadQueue(1);
    const [a, b] = [job(), job()];
    queue.push("a", a.run);
    queue.push("b", b.run);
    queue.cancelAll();
    a.state.finish();
    await settle();
    expect([a.state.aborted, b.state.started]).toEqual([true, false]);
  });
});
