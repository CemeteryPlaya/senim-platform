import { isAppError } from "@/platform/errors";

/** Очередь из identity; identity не ответил — `null` (экран объясняет и не падает целиком). Прочие отказы — как есть. */
export async function queueOrNull<T>(load: Promise<T>): Promise<T | null> {
  try {
    return await load;
  } catch (e) {
    if (isAppError(e) && e.code === "UNAVAILABLE") return null;
    throw e;
  }
}
