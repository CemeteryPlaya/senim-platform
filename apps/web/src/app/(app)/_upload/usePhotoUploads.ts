"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import { files as filesTexts } from "@/i18n/ru/files";
import { createUploadQueue } from "@/features/upload/queue";
import { blockedBy, doneFileIds, initialState, uploaderReducer, type UploadBlock, type UploaderState } from "@/features/upload/state";
import { resizePhoto } from "@/features/upload/resize";
import { contentTypeOf, isHeic, orStalled, sendToTarget } from "@/features/upload/transfer";
import { handleActionError, type UploaderItem } from "@/kit";
import type { UploadPurpose } from "@/modules/files/client";
import type { ActionResult } from "@/platform/action";
import { logger } from "@/platform/logger";
import { randomKey } from "../_shell/client-key";
import { outcomeOf } from "../_shell/form";
import { createUploadAction, discardUploadAction, finalizeUploadAction } from "./actions";

/** Уже сохранённое фото (редактирование): id файла и адрес превью из хранилища. */
export type SavedPhoto = { id: string; src: string };

/** Файл, загруженный этой формой: адрес — с сервера (`blob:` не переживает страницу), `at` — когда загружен. */
export type ReadyFile = { id: string; name: string; url: string; at: number };

export type PhotoUploads = {
  /** Файлы для `Uploader` из kit. */
  items: UploaderItem[];
  /** id загруженных файлов в порядке на экране — их сохраняет форма. */
  fileIds: string[];
  /** Почему форму рано отправлять (`fileIds` неполны): файл ещё грузится или не загрузился; `null` — можно. */
  blocked: UploadBlock;
  add: (files: File[]) => void;
  remove: (id: string) => void;
  retry: (id: string) => void;
  /** id готового файла по id на экране; ещё не загружен — `null`. */
  fileIdOf: (id: string) => string | null;
  /** Вернуть файлы из памяти формы; уже показанные не повторяются, `removed` — id сохранённых, которые человек убрал. */
  restore: (files: readonly ReadyFile[], removed: readonly string[]) => void;
};

/** Сколько файлов поля грузится разом; остальные ждут и показываются загружающимися. */
const PARALLEL = 2;

/** Сбой загрузки: результат действия (его текст по-русски) или исключение сети и хранилища (общий текст). */
class UploadFailed extends Error {}

/** Файлы автомата `src/features/upload` → пропсы `Uploader` kit. Имя файла — из выбора, у сохранённых — «Фото N». */
export function uploaderItems(state: UploaderState, names: ReadonlyMap<string, string>, savedName: (n: number) => string): UploaderItem[] {
  return state.items.map((item, index) => {
    const base = { id: item.localId, name: names.get(item.localId) ?? savedName(index + 1), previewUrl: item.src };
    switch (item.status) {
      case "uploading":
        return { ...base, state: "uploading", progress: item.progress };
      case "error":
        return { ...base, state: "error", error: item.error };
      case "done":
        return { ...base, state: "done" };
    }
  });
}

/**
 * Загрузка фото для `Uploader` kit: автомат `uploaderReducer` и прямая загрузка в хранилище, как в v1 — createUpload
 * (Server Action) → PUT байтов по подписанной цели (`sendToTarget`, с ходом) → finalizeUpload. HEIC: тип по расширению
 * (`contentTypeOf`), превью — с сервера (браузер его не покажет). «Сессия истекла» и «нужно согласие» уводят на экран v2
 * с возвратом (`outcomeOf`). Убранный новый файл удаляется на сервере, а незагруженный прерывается; сохранённый открепит
 * модуль-владелец при сохранении формы. `onReady` — файл загружен (форма с памятью запоминает его). Уход с экрана прерывает загрузки. Адреса превью (`blob:`) освобождаются при удалении и размонтировании.
 */
export function usePhotoUploads(purpose: UploadPurpose, saved: readonly SavedPhoto[], savedName: (n: number) => string, onReady?: (file: ReadyFile) => void): PhotoUploads {
  const [state, dispatch] = useReducer(
    uploaderReducer,
    saved.map((p) => ({ id: p.id, url: p.src })),
    initialState,
  );
  const files = useRef(new Map<string, File>());
  /** Имена выбранных файлов (подпись превью и кнопок «Убрать: …»): автомат их не хранит. */
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  const blobs = useRef(new Set<string>());
  const savedIds = useRef(new Set(saved.map((p) => p.id)));
  const [queue] = useState(() => createUploadQueue(PARALLEL));

  useEffect(() => {
    const created = blobs.current;
    return () => {
      queue.cancelAll();
      for (const url of created) URL.revokeObjectURL(url);
      created.clear();
    };
  }, [queue]);

  /** Ответ действия: успех — данные; уход со страницы — `null`; ошибка — исключение с текстом сервиса. */
  function settle<T>(result: ActionResult<T>): T | null {
    const outcome = outcomeOf(result, window.location);
    if (outcome.kind === "success") return outcome.data;
    if (outcome.kind === "leave") {
      window.location.assign(outcome.href);
      return null;
    }
    throw new UploadFailed(outcome.error);
  }

  /** Файл больше не нужен: сбой удаления человеку не важен — неприкреплённый файл уберёт чистка. */
  async function discard(fileId: string) {
    try {
      await discardUploadAction({ fileId });
    } catch (e) {
      logger.warn("app.upload: discard failed", { error: e });
    }
  }

  /** Сохранить загруженное; ответ пришёл, когда его уже не ждут (файл убрали, вышло время), — файл никому не нужен. */
  async function finalize(token: string, signal: AbortSignal) {
    const saving = finalizeUploadAction({ token });
    try {
      return await orStalled(saving, signal);
    } catch (e) {
      void saving.then(
        (late) => void (late.ok && discard(late.data.id)),
        () => {},
      );
      throw e;
    }
  }

  /** Весь путь одного файла; `signal` прерван — файл убрали или ушли с экрана: ни шага дальше и ни слова об ошибке. */
  async function upload(localId: string, signal: AbortSignal) {
    const picked = files.current.get(localId);
    if (!picked) return;
    try {
      // Большое фото уменьшается на телефоне до загрузки (HEIC и PDF — как есть); повтор берёт исходный выбор.
      const file = await resizePhoto(picked);
      // До createUpload: он расходует суточный предел файлов.
      if (signal.aborted) return;
      const created = settle(await orStalled(createUploadAction({ purpose, contentType: contentTypeOf(file), size: file.size }), signal));
      if (!created) return;
      await sendToTarget(created.target, file, (progress) => dispatch({ type: "progress", localId, progress }), signal);
      const done = settle(await finalize(created.token, signal));
      if (!done) return;
      dispatch({ type: "done", localId, fileId: done.id, url: done.url, serverPreview: isHeic(picked) });
      onReady?.({ id: done.id, name: picked.name, url: done.url, at: Date.now() });
    } catch (e) {
      if (signal.aborted) return;
      // Отказ сервиса — его понятный текст; сеть, хранилище и прочее — общий текст (подробности не показываем).
      if (e instanceof UploadFailed) return dispatch({ type: "failed", localId, error: e.message || filesTexts.uploader.failed });
      // Устаревшая вкладка (сайт выложен заново): перезагрузка страницы (`null`) — показывать нечего; перезагрузка была
      // только что — «Сайт обновился…» у файла.
      const view = handleActionError(e);
      if (view === null) return;
      dispatch({ type: "failed", localId, error: view.stale ? view.text : filesTexts.uploader.failed });
    }
  }

  const start = (localId: string) => queue.push(localId, (signal) => upload(localId, signal));

  function add(selected: File[]) {
    const items = selected.map((file) => {
      const localId = randomKey();
      const src = URL.createObjectURL(file);
      files.current.set(localId, file);
      blobs.current.add(src);
      return { localId, src, name: file.name };
    });
    setNames((current) => new Map([...current, ...items.map((item) => [item.localId, item.name] as const)]));
    dispatch({ type: "added", items: items.map(({ localId, src }) => ({ localId, src })) });
    for (const item of items) start(item.localId);
  }

  function remove(localId: string) {
    const item = state.items.find((i) => i.localId === localId);
    dispatch({ type: "removed", localId });
    files.current.delete(localId);
    queue.cancel(localId);
    if (item && blobs.current.delete(item.src)) URL.revokeObjectURL(item.src);
    if (item?.status === "done" && !savedIds.current.has(item.fileId)) void discard(item.fileId);
  }

  function retry(localId: string) {
    dispatch({ type: "retrying", localId });
    start(localId);
  }

  function restore(ready: readonly ReadyFile[], removed: readonly string[]) {
    const own = ready.filter((file) => !savedIds.current.has(file.id));
    setNames((current) => new Map([...current, ...own.map((file) => [file.id, file.name] as const)]));
    dispatch({ type: "restored", items: ready, removed });
  }

  return {
    items: uploaderItems(state, names, savedName),
    fileIds: doneFileIds(state),
    blocked: blockedBy(state),
    add,
    remove,
    retry,
    fileIdOf: (id) => state.items.flatMap((item) => (item.localId === id && item.status === "done" ? [item.fileId] : []))[0] ?? null,
    restore,
  };
}
