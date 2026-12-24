"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { UploadBlock } from "@/features/upload/state";
import { PHOTO_ACCEPT } from "@/features/upload/transfer";
import { chat as chatTexts } from "@/i18n/ru/app/chat";
import { masterDeal } from "@/i18n/ru/app/master-deal";
import { files as filesTexts } from "@/i18n/ru/files";
import { Chat, ChatComposer, handleActionError, isStaleAction, Notice, StaleNotice, toast, Uploader } from "@/kit";
import type { Device } from "@/platform/device";
import { randomKey } from "../../_shell/client-key";
import { outcomeOf } from "../../_shell/form";
import type { DealSide } from "../../_shell/side";
import { scrollToRefusal } from "../../_upload/usePhotoRefusal";
import { usePhotoUploads } from "../../_upload/usePhotoUploads";
import { loadChatAction, sendMessageAction } from "../actions";
import type { ChatRoomModel } from "../_parts/chat-view";
import { ClientPhone } from "../_parts/ClientPhone";
import { mergeRoom, type RoomState } from "../_parts/room-state";
import { createGate, shouldPoll } from "../_parts/single-flight";

const t = chatTexts.room;
const tm = masterDeal.chat.room;

/** Как часто обновлять ленту, пока вкладка видна (как в v1). */
export const POLL_MS = 5_000;
/** Пауза опроса после «слишком часто» от сервера. */
const PAUSE_MS = 30_000;

const here = () => ({ pathname: window.location.pathname, search: window.location.search });

export type ChatRoomProps = {
  offerId: string;
  initial: ChatRoomModel;
  /** Чьими глазами: подписи ленты и поля ввода называют собеседника (мастеру — покупатель, покупателю — мастер). */
  side: DealSide;
  device: Device;
  /** Предел длины сообщения (из модуля). */
  maxLength: number;
  /** Предел числа фото в сообщении (из модуля). */
  maxAttachments: number;
};

type Attached = { fileIds: string[]; blocked: UploadBlock };
const NOTHING_ATTACHED: Attached = { fileIds: [], blocked: null };

/**
 * Фото к сообщению: загрузка общим автоматом `v2/_upload` с назначением MESSAGE (то же, что у модуля files для чата),
 * превью и «Убрать». Своё состояние — перемонтируется после отправки (ключ), сообщает наверх id готовых файлов.
 */
function AttachPanel({ max, onChange }: { max: number; onChange: (state: Attached) => void }) {
  const uploads = usePhotoUploads("MESSAGE", [], t.photo);
  const ids = uploads.fileIds.join(",");
  useEffect(() => {
    onChange({ fileIds: ids ? ids.split(",") : [], blocked: uploads.blocked });
  }, [ids, uploads.blocked, onChange]);
  return (
    <Uploader
      label={t.attach.title}
      items={uploads.items}
      onAdd={uploads.add}
      onRemove={uploads.remove}
      onRetry={uploads.retry}
      onReject={(_files, reason) => toast.error(reason === "type" ? t.attach.notPhoto : t.attach.limit(max))}
      max={max}
      accept={PHOTO_ACCEPT}
      capture="environment"
    />
  );
}

/**
 * Лента диалога и поле ввода. Новые сообщения — опросом серверного действия раз в 5 с (не чаще одного запроса за раз,
 * не на скрытой вкладке); отправка — серверным действием, после успеха лента заменяется ответом (оптимистичного
 * добавления нет). Ошибка отправки — текст у поля, набранное остаётся. На телефоне прокручивается страница.
 *
 * Вкладка устарела (сайт выложен заново, сервер не знает действие): опрос останавливается, у поля ввода — «Сайт
 * обновился» с кнопкой «Обновить». Плашка стоит там, где взгляд: на телефоне лента прокручивает страницу и стоит
 * у последнего сообщения, плашку над лентой не было бы видно. Сам опрос страницу не перезагружает, набранное не теряется.
 * Отправка, как любое действие человека, перезагружает страницу (`handleActionError`), а если перезагрузка была только
 * что — та же плашка. Прочие ошибки отправки (связь, фото ещё грузятся или не загрузились) показываются под ней, а не вместо неё:
 * прямо над полем ввода, под панелью фото. Над панелью текст уходил бы за верхний край — незагруженные фото высокие.
 */
export function ChatRoom({ offerId, initial, side, device, maxLength, maxAttachments }: ChatRoomProps) {
  const words = side === "EXECUTOR" ? tm : t;
  const [room, setRoom] = useState<RoomState>(() => ({ model: initial, urlsAt: Date.now() }));
  const { model } = room;
  /** До какого времени опрос молчит (лимит частоты на сервере): без ошибки на экране. */
  const pausedUntil = useRef(0);
  const [error, setError] = useState<string | null>(null);
  /** Вкладка устарела (выяснил опрос или отправка): опрос стоит, у поля ввода — «Сайт обновился». */
  const [stale, setStale] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attached, setAttached] = useState<Attached>(NOTHING_ATTACHED);
  /** Отправку отклонили из-за фото; текст об этом стоит, пока фото мешают, и уходит сам. */
  const [photosRefused, setPhotosRefused] = useState(false);
  if (photosRefused && attached.blocked === null) setPhotosRefused(false);
  const photosError = photosRefused && attached.blocked ? (attached.blocked === "failed" ? filesTexts.uploader.unfinished : t.attach.wait) : null;
  const errorBox = useRef<HTMLDivElement>(null);
  /** Растёт после отправки: панель фото перемонтируется пустой. */
  const [panelKey, setPanelKey] = useState(0);
  /** Поколение ленты: ответ опроса, начатого до отправки, устарел и не применяется. */
  const epoch = useRef(0);

  const leave = (href: string) => window.location.assign(href);

  const gates = useRef({ poll: createGate(), send: createGate() });
  /** Последняя неудачная отправка: её ключ повтора и содержимое (текст и фото). */
  const pending = useRef<{ key: string; content: string } | null>(null);

  const refresh = useCallback(async () => {
    const gate = gates.current.poll;
    if (!gate.enter()) return;
    const started = epoch.current;
    try {
      const result = await loadChatAction({ offerId });
      if (!result.ok && result.code === "RATE_LIMITED") pausedUntil.current = Date.now() + PAUSE_MS;
      const outcome = outcomeOf(result, here());
      if (epoch.current !== started) return;
      if (outcome.kind === "success") setRoom((prev) => mergeRoom(prev, outcome.data, Date.now()));
      else if (outcome.kind === "leave") leave(outcome.href);
    } catch (e) {
      // Вкладка устарела: опрос больше не нужен — без перезагрузки, чтобы набранное не пропало.
      if (isStaleAction(e)) setStale(true);
      // Иначе сеть пропала на секунду: следующий тик попробует снова.
    } finally {
      gate.leave();
    }
  }, [offerId]);

  useEffect(() => {
    if (stale) return;
    const tick = () => {
      if (shouldPoll(document.visibilityState) && Date.now() >= pausedUntil.current) void refresh();
    };
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh, stale]);

  /** Отправка: повторное нажатие, пока идёт прошлая, ничего не делает (одно сообщение). `false` — текст остаётся в поле. */
  const send = async (text: string): Promise<boolean> => {
    const gate = gates.current.send;
    if (!gate.enter()) return false;
    setError(null);
    if (attached.blocked) {
      gate.leave();
      // Поле ввода прилипает к низу и видно всегда, а текст над ним при прокрученной вверх странице — нет. Фокус не трогаем.
      flushSync(() => setPhotosRefused(true));
      scrollToRefusal(errorBox.current);
      return false;
    }
    epoch.current += 1;
    // Ключ повтора: та же отправка (тот же текст и те же фото после сбоя) — тот же ключ, и записанное до обрыва сообщение
    // не задвоится; изменённый текст или фото — новое сообщение, новый ключ.
    const content = JSON.stringify({ text, fileIds: attached.fileIds });
    const clientKey = pending.current?.content === content ? pending.current.key : randomKey();
    pending.current = { key: clientKey, content };
    try {
      const outcome = outcomeOf(await sendMessageAction({ offerId, text, fileIds: attached.fileIds, clientKey }), here());
      epoch.current += 1;
      if (outcome.kind === "success") {
        pending.current = null;
        setRoom((prev) => mergeRoom(prev, outcome.data, Date.now()));
        setAttachOpen(false);
        setAttached(NOTHING_ATTACHED);
        setPanelKey((key) => key + 1);
        return true;
      }
      if (outcome.kind === "leave") leave(outcome.href);
      else setError(outcome.error);
      return false;
    } catch (e) {
      const view = handleActionError(e);
      // Страница перезагружается (устаревшая вкладка) или уходит (`redirect()`): показывать нечего.
      if (view === null) return false;
      if (view.stale) setStale(true);
      else setError(t.sendFailed);
      return false;
    } finally {
      gate.leave();
    }
  };

  // Телефон покупателя до оферты (флаг clientPhoneConsent): над полем ввода; скрыть свой номер можно и в закрытом чате.
  const phone = model.clientPhone && (
    <ClientPhone
      offerId={offerId}
      view={model.clientPhone}
      device={device}
      onChanged={(next) => {
        epoch.current += 1;
        setRoom((prev) => mergeRoom(prev, next, Date.now()));
      }}
    />
  );

  // Вкладка устарела — плашка в слоте поля ввода (и в закрытом чате тоже): там, где стоит взгляд.
  const staleNotice = stale && <StaleNotice />;
  const composer = model.canWrite ? (
    <>
      {phone}
      {staleNotice}
      {attachOpen && !model.beforeOffer && <AttachPanel key={panelKey} max={maxAttachments} onChange={setAttached} />}
      {(photosError ?? error) && (
        <div ref={errorBox}>
          <Notice tone="danger" live>
            {photosError ?? error}
          </Notice>
        </div>
      )}
      <ChatComposer
        device={device}
        onSend={send}
        onAttach={model.beforeOffer ? undefined : () => setAttachOpen(true)}
        // Незагруженное фото без текста тоже нажимается: иначе не сказать, что мешает отправке.
        allowEmpty={attached.fileIds.length > 0 || attached.blocked !== null}
        maxLength={maxLength}
        label={words.composerLabel}
        placeholder={words.composerPlaceholder}
        // Цель подсказки «buyer-chat» (спека 2026-12-15, §4.2); сценарий монтирует экран только до оферты (`chatGuide`).
        guide="chat-input"
      />
    </>
  ) : (
    <>
      {phone}
      {staleNotice}
      <Notice tone="warn" title={t.closedTitle}>
        <p>{model.closedReason}</p>
        {model.operatorReason && <p>{t.closedReason(model.operatorReason)}</p>}
      </Notice>
    </>
  );

  return <Chat messages={model.messages} label={words.log} pageScroll={device === "mobile"} fill composer={composer} />;
}
