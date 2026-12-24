import { describe, expect, it } from "vitest";
import { ROOM_ITEMS, restorable, withRemoved, withSent, withUnsent, type RoomFile, type RoomMemory } from "./room-memory";
import { mergeSaved } from "./wizard-memory";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-24T10:00:00Z");
const file = (id: string, patch: Partial<RoomFile> = {}): RoomFile => ({ id, name: `${id}.jpg`, url: `/${id}`, at: NOW, sent: false, ...patch });
const memory = (patch: Partial<RoomMemory> = {}): RoomMemory => ({ description: "", confirmed: false, files: [], design: [], removed: [], ...patch });

describe("память шага «Комната»", () => {
  it("неприкреплённый файл старше 23 часов не восстанавливается: через сутки его нет на сервере; прикреплённый — по сроку не отбрасывается", () => {
    const files = [file("fresh", { at: NOW - 22 * HOUR }), file("old", { at: NOW - 23 * HOUR - 1 }), file("saved", { at: NOW - 48 * HOUR, sent: true })];
    expect(restorable(files, NOW).map((f) => f.id)).toEqual(["fresh", "saved"]);
  });

  it("отправка шага помечает файлы формы; отказ возвращает «не отправлено» только тем, что ушли этой отправкой", () => {
    const before = memory({ files: [file("a", { sent: true }), file("b"), file("истёк")], design: [file("d")] });
    const after = withSent(before, ["a", "b", "d"]);
    expect(after.files.map((f) => [f.id, f.sent])).toEqual([["a", true], ["b", true]]);
    expect(after.design.map((f) => f.sent)).toEqual([true]);
    const refused = withUnsent(after, before);
    expect(refused.files.map((f) => [f.id, f.sent])).toEqual([["a", true], ["b", false]]);
    expect(refused.design.map((f) => f.sent)).toEqual([false]);
  });

  it("убранный файл забывается и помнится как убранный — один раз", () => {
    const once = withRemoved(memory({ files: [file("a")], design: [file("d")] }), "a");
    expect(once).toMatchObject({ files: [], removed: ["a"] });
    expect(once.design).toHaveLength(1);
    expect(withRemoved(once, "a").removed).toEqual(["a"]);
  });

  it("испорченная память: чужие элементы списков отбрасываются", () => {
    const saved = { description: "текст", files: [file("a"), { ...file("b"), at: "вчера" }, { id: "c" }, null], design: {}, removed: ["x", 5] };
    expect(mergeSaved(memory(), saved, ROOM_ITEMS)).toEqual(memory({ description: "текст", files: [file("a")], removed: ["x"] }));
  });
});
