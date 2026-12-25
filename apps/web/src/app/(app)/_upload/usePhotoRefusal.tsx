"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { UploadBlock } from "@/features/upload/state";
import { files as filesTexts } from "@/i18n/ru/files";

/** Прокрутить к тексту отказа, если он есть: по центру окна, как поля с ошибкой в `useActionForm`. */
export function scrollToRefusal(node: Element | null | undefined): void {
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  node?.scrollIntoView({ block: "center", behavior });
}

/**
 * Отказ отправить форму, у которой фото не загрузилось. Текст вычисляется, пока ошибка стоит: «Повторить» и «Убрать» —
 * не ввод в поле, и сохранённый текст (как ошибки `useActionForm`) висел бы и после исправления.
 */
export function usePhotoRefusal(blocked: UploadBlock) {
  /** Раздел фото (`tabIndex={-1}`): диктор читает его с ошибкой. Внутри, прямым потомком, — `PhotoError`. */
  const section = useRef<HTMLDivElement>(null);
  const [refused, setRefused] = useState(false);
  // Фото исправлены: ошибка следующего фото — ещё не отказ в отправке.
  if (refused && blocked === null) setRefused(false);

  return {
    section,
    error: refused && blocked === "failed" ? filesTexts.uploader.unfinished : undefined,
    refuse() {
      // Текст нужен на странице сразу: к нему прокручиваем. Он стоит под кнопками загрузчика, и на телефоне док с главной
      // кнопкой закрывал бы его.
      flushSync(() => setRefused(true));
      section.current?.focus({ preventScroll: true });
      scrollToRefusal(section.current?.querySelector(":scope > [role=alert]"));
    },
  };
}

/** Ошибка раздела фото: тот же вид, что у полей kit. */
export function PhotoError({ children }: { children: string | null | undefined }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-sub text-danger">
      {children}
    </p>
  );
}
