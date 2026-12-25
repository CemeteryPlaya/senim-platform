// Память шага «Комната» (чистая логика): описание, отметка и файлы, которые загрузила эта вкладка. Страница шага может
// открыться прежней (кнопка «назад» браузера) — с файлами, какими они были до последнего сохранения. Поэтому список на
// экране складывается из файлов страницы без убранных человеком (`removed`) и файлов памяти.

/** `sent` — файл ушёл на сервер вместе с шагом и прикреплён к черновику. */
export type RoomFile = { id: string; name: string; url: string; at: number; sent: boolean };

export type RoomMemory = {
  description: string;
  confirmed: boolean;
  files: RoomFile[];
  design: RoomFile[];
  /** id файлов, которые человек убрал: прежняя страница показала бы их снова. */
  removed: string[];
};

function isRoomFile(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const f = value as Record<string, unknown>;
  return [f.id, f.name, f.url].every((v) => typeof v === "string") && typeof f.at === "number" && typeof f.sent === "boolean";
}

/** Проверка элементов списков памяти (`useStepMemory`): sessionStorage — чужие данные. */
export const ROOM_ITEMS = { files: isRoomFile, design: isRoomFile, removed: (value: unknown) => typeof value === "string" };

/** Неприкреплённый файл сервер удаляет через сутки; час — запас, чтобы его успели отправить. */
const UNSENT_TTL_MS = 23 * 3_600_000;

/** Файлы, которые ещё есть на сервере: удалённый сервер не прикрепит, и шаг не сохранится. */
export const restorable = (files: readonly RoomFile[], now: number = Date.now()): RoomFile[] => files.filter((f) => f.sent || now - f.at < UNSENT_TTL_MS);

/** Шаг уходит на сервер с файлами `ids`: они прикреплены; прочих на экране нет — забываются. */
export function withSent(memory: RoomMemory, ids: readonly string[]): RoomMemory {
  const sent = (files: readonly RoomFile[]) => files.filter((f) => ids.includes(f.id)).map((f) => ({ ...f, sent: true }));
  return { ...memory, files: sent(memory.files), design: sent(memory.design) };
}

/** Сервер отказал: файлы, ушедшие этой отправкой, остались неприкреплёнными; `before` — память до отправки. */
export function withUnsent(memory: RoomMemory, before: Pick<RoomMemory, "files" | "design">): RoomMemory {
  const attached = new Set([...before.files, ...before.design].filter((f) => f.sent).map((f) => f.id));
  const unsent = (files: readonly RoomFile[]) => files.map((f) => ({ ...f, sent: attached.has(f.id) }));
  return { ...memory, files: unsent(memory.files), design: unsent(memory.design) };
}

export function withRemoved(memory: RoomMemory, id: string): RoomMemory {
  const without = (files: readonly RoomFile[]) => files.filter((f) => f.id !== id);
  return { ...memory, files: without(memory.files), design: without(memory.design), removed: [...memory.removed.filter((x) => x !== id), id] };
}
