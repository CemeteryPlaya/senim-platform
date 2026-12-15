"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

export type IntentLinkProps = Omit<ComponentProps<typeof Link>, "prefetch">;

/**
 * Ссылка, которая предзагружает адрес только по намерению (спека 2026-12-15, §3.2; рецепт `02-guides/prefetching.md`
 * Next 16): до первого наведения, касания или фокуса — `prefetch={false}`, после — `null` (обычная предзагрузка Next).
 * `pointerenter` срабатывает и на касание. Для строк списков, карточек, тихих ссылок и фильтров: каждая предзагрузка —
 * динамический рендер с корневым layout. Вкладки, колокольчик, верхнее меню, главная кнопка (`ButtonLink`) и «Назад»
 * (`BackLink`) предзагружаются сразу — им этот компонент не нужен. Переданные `onPointerEnter` и `onFocus` вызываются.
 */
export function IntentLink({ onPointerEnter, onFocus, ...rest }: IntentLinkProps) {
  const [active, setActive] = useState(false);
  return (
    <Link
      {...rest}
      prefetch={active ? null : false}
      onPointerEnter={(event) => {
        setActive(true);
        onPointerEnter?.(event);
      }}
      onFocus={(event) => {
        setActive(true);
        onFocus?.(event);
      }}
    />
  );
}
