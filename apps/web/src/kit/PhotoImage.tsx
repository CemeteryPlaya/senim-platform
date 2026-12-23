"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { cn } from "./cn";

export type PhotoImageProps = {
  src: string;
  alt: string;
  /** Ширина картинки на экране для `next/image` (`sizes`): браузер берёт подходящий размер, а не оригинал. */
  sizes: string;
  /**
   * Фото первого экрана: грузится сразу и видно ещё до гидратации (без проявления). `"main"` — главный снимок экрана, один
   * на страницу: браузер берёт его первым в очереди.
   */
  eager?: boolean | "main";
  className?: string;
};

/**
 * Загруженные людьми файлы раздаёт `/api/files/*` по подписанной ссылке с сроком: через оптимизатор картинок они не
 * идут (чужой кеш для приватного файла, а у ссылки есть query). Статика интерфейса (`/stand-photos/…`) — через него.
 */
export function bypassOptimizer(src: string): boolean {
  return !src.startsWith("/stand-photos/");
}

/**
 * Фото, заполняющее родителя (`photo-frame`, `relative` с заданным соотношением сторон — сдвига раскладки нет):
 * `next/image` с `fill`, `sizes` и проявлением `opacity` за 200 мс, когда картинка загрузилась. До этого — заливка
 * `photo-fallback` обёртки. Уже загруженную до гидратации картинку подхватывает проверка `complete`. Без скриптов и при
 * `prefers-reduced-motion` картинка видна сразу (`photo-reveal`). Фото первого экрана (`eager`) не проявляется: прозрачное
 * до гидратации фото свело бы раннюю загрузку на нет.
 */
export function PhotoImage({ src, alt, sizes, eager = false, className }: PhotoImageProps) {
  const ref = useRef<HTMLImageElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (ref.current?.complete) setReady(true);
  }, []);
  // Файл не загрузился: нейтральная заливка `photo-fallback` обёртки вместо значка «битая картинка»; затемнение и капсулы
  // поверх фото (`photo-overlay`) не показываются, пока нет `data-ready`.
  if (failed) return null;
  return (
    <Image
      ref={ref}
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      loading={eager ? "eager" : "lazy"}
      {...(eager === "main" ? { fetchPriority: "high" as const } : {})}
      unoptimized={bypassOptimizer(src)}
      onLoad={() => setReady(true)}
      onError={() => setFailed(true)}
      data-ready={ready ? "" : undefined}
      className={cn(!eager && "photo-reveal", "object-cover", className)}
    />
  );
}
