import type { UploadTarget } from "@/modules/files/client";

/**
 * Что показывать в выборе файлов. HEIC/HEIF (фото iPhone) — явно: на Windows без кодека HEIF
 * и в части браузеров Android они не входят в image/*. Сервер раскодирует HEIC сам (files.processImage).
 */
export const PHOTO_ACCEPT = "image/*,image/heic,image/heif,.heic,.heif";

/**
 * Тип для подписи цели: у HEIC из галереи браузер иногда не указывает тип или пишет «двоичные данные» —
 * тогда берём по расширению. Окончательно тип проверяет сервер по байтам.
 */
export function contentTypeOf(file: File): string {
  if (file.type && file.type !== "application/octet-stream") return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext === "heic" || ext === "heif") return `image/${ext}`;
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  return "application/octet-stream";
}

/** HEIC/HEIF: браузеры, кроме Safari, не показывают его в <img>, поэтому превью берём с сервера. */
export function isHeic(file: File): boolean {
  return /^image\/hei[cf]/.test(contentTypeOf(file));
}

/** Сколько отправка может стоять без хода, а сервер — молчать, прежде чем это отказ. */
export const STALL_MS = 45_000;

/**
 * Ответ сервера или отказ: через STALL_MS без ответа и сразу при прерывании `signal`. Сам запрос не отменяется — у
 * серверного действия такой возможности нет, поэтому поздний ответ разбирает вызывающий.
 */
export async function orStalled<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let stop = () => {};
  const stopped = new Promise<never>((_, reject) => (stop = () => reject(new Error("upload stopped"))));
  const timer = setTimeout(stop, STALL_MS);
  signal.addEventListener("abort", stop);
  if (signal.aborted) stop();
  try {
    return await Promise.race([work, stopped]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

function putWithProgress(
  target: Extract<UploadTarget, { kind: "http" }>,
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    // XMLHttpRequest, а не fetch: у fetch нет прогресса отправки.
    const xhr = new XMLHttpRequest();
    xhr.open(target.method, target.url);
    for (const [name, value] of Object.entries(target.headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`upload ${xhr.status}`)));
    xhr.onerror = () => reject(new Error("upload network error"));
    signal.addEventListener("abort", () => xhr.abort());
    xhr.send(file);
  });
}

async function transfer(target: UploadTarget, file: File, onProgress: (percent: number) => void, signal: AbortSignal): Promise<void> {
  if (target.kind === "http") return putWithProgress(target, file, onProgress, signal);
  // SDK Blob нужен только когда выбран vercel-blob — грузим его по требованию.
  const { put } = await import("@vercel/blob/client");
  await put(target.pathname, file, {
    access: "private",
    token: target.clientToken,
    contentType: target.contentType,
    abortSignal: signal,
    onUploadProgress: ({ percentage }) => onProgress(Math.round(percentage)),
  });
}

/**
 * Отправка байтов напрямую в хранилище по цели из createUpload. Прерывание `signal` и STALL_MS без хода останавливают
 * запрос и отклоняют обещание сразу, не дожидаясь хранилища: иначе зависшая отправка навсегда заняла бы место в очереди.
 */
export async function sendToTarget(target: UploadTarget, file: File, onProgress: (percent: number) => void, signal: AbortSignal): Promise<void> {
  const stop = new AbortController();
  const stopNow = () => stop.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(stopNow, STALL_MS);
  };
  if (signal.aborted) throw new Error("upload aborted");
  signal.addEventListener("abort", stopNow);
  const stopped = new Promise<never>((_, reject) => stop.signal.addEventListener("abort", () => reject(new Error("upload stopped"))));
  try {
    alive();
    const progress = (percent: number) => {
      alive();
      onProgress(percent);
    };
    await Promise.race([transfer(target, file, progress, stop.signal), stopped]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stopNow);
  }
}
