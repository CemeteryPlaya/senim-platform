import { mkdir, open, readFile, rename, rm, writeFile, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { localDownloadUrl, type SignOpts } from "../signing";
import type { StorageProvider, StreamOutcome } from "../storage";

/** Полный путь внутри корня; ключ с «..» или абсолютный путь не выпускает за его пределы. */
export function resolveInside(root: string, key: string): string {
  const base = path.resolve(root);
  const full = path.resolve(base, key);
  if (!full.startsWith(base + path.sep)) throw new Error("Недопустимый ключ файла");
  return full;
}

export async function readOrNull(full: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(full));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** Новый файл на запись; уже есть — null. */
async function openNew(full: string): Promise<FileHandle | null> {
  try {
    return await open(full, "wx");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return null;
    throw e;
  }
}

/** Поток в открытый файл, пока он в пределе; файл закрывает. Ошибка чтения — обрыв связи; ошибка записи — вызывающему как есть. */
async function writeLimited(file: FileHandle, body: ReadableStream<Uint8Array>, maxBytes: number): Promise<StreamOutcome> {
  const reader = body.getReader();
  let total = 0;
  try {
    for (;;) {
      const chunk = await reader.read().catch(() => null);
      if (!chunk) return "interrupted";
      if (chunk.done) return total === 0 ? "empty" : "stored";
      total += chunk.value.length;
      if (total > maxBytes) return "tooLarge";
      await file.appendFile(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    await file.close();
  }
}

/**
 * Папка на диске — разработка и сервер с томом (на Vercel файловая система функции временная).
 * Ссылки на скачивание подписаны HMAC и обслуживаются маршрутом /api/files/[...key];
 * загрузка — PUT на /api/files/upload с токеном загрузки.
 */
export function createLocalStorage(root: string, sign?: () => SignOpts): StorageProvider {
  return {
    name: "local",
    async put(key, body) {
      const full = resolveInside(root, key);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, body);
    },
    async putStream(key, body, maxBytes) {
      const full = resolveInside(root, key);
      await mkdir(path.dirname(full), { recursive: true });
      // Сначала временный файл: обрыв не оставляет обрезка под ключом, а повтор не портит уже принятое. Имя одно на ключ:
      // приём под ключ — один за раз, иначе десяток запросов с одним токеном занял бы на диске десять пределов.
      const part = `${full}.part`;
      const file = await openNew(part);
      if (!file) {
        await body.cancel().catch(() => undefined);
        return "interrupted";
      }
      let moved = false;
      try {
        const outcome = await writeLimited(file, body, maxBytes);
        if (outcome === "stored") {
          await rename(part, full);
          moved = true;
        }
        return outcome;
      } finally {
        // После переименования под этим именем уже может идти следующий приём.
        if (!moved) await rm(part, { force: true });
      }
    },
    async get(key) {
      return readOrNull(resolveInside(root, key));
    },
    async delete(key) {
      await rm(resolveInside(root, key), { force: true });
    },
    async downloadUrl(key, opts) {
      return localDownloadUrl(key, opts, sign?.());
    },
    async uploadTarget(_key, opts) {
      return {
        kind: "http",
        url: `/api/files/upload?${new URLSearchParams({ token: opts.token })}`,
        method: "PUT",
        headers: { "content-type": opts.contentType },
      };
    },
  };
}
