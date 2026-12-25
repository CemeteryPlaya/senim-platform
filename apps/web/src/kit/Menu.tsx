"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { Ellipsis } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useState, type RefObject } from "react";
import type { Device } from "@/platform/device";
import { cn } from "./cn";
import { presence } from "./motion";
import { Sheet } from "./Sheet";

export type MenuItem = {
  label: string;
  /** Вторая строка под подписью, когда по одной подписи не понять, что пункт ещё и решает («Нужно что-то изменить?…»). */
  hint?: string;
  /** Переход на другой экран (ссылка). */
  href?: string;
  /** Действие на экране. Если задан и `href`, срабатывает ссылка. */
  onSelect?: () => void;
  /** `danger` — необратимое или рискованное действие (цвет `danger`); подтверждайте его через `ConfirmDialog`. */
  tone?: "danger";
};

export type MenuProps = {
  /** Имя кнопки-триггера для диктора и заголовок шторки («Действия со сделкой»). */
  label: string;
  items: readonly MenuItem[];
  device: Device;
  /**
   * Ссылка на кнопку «три точки». Окно, открытое пунктом меню (`ConfirmDialog` без `trigger`), возвращает фокус
   * сюда: `returnFocusTo={triggerRef}`.
   */
  triggerRef?: RefObject<HTMLButtonElement | null>;
};

const ITEM_BASE = "flex w-full items-center text-left text-body no-underline";

const toneClass = (tone: MenuItem["tone"]): string => (tone === "danger" ? "text-danger" : "text-ink");

/** Подпись пункта и, если есть, пояснение под ней вторичным текстом. */
function ItemText({ item }: { item: MenuItem }) {
  if (!item.hint) return item.label;
  return (
    <span className="flex flex-col gap-1">
      <span>{item.label}</span>
      <span className="text-sub text-muted">{item.hint}</span>
    </span>
  );
}

/**
 * Кнопка «три точки» — круг 48 px без своего материала на обоих устройствах, при наведении — заливка fill. Она стоит в
 * строке заголовка (`PageTitle trailing`), которая в покое не плавает над содержимым: стекло без плавания — подделка
 * (разбор 3.2), и одна кнопка не выглядит по-разному на телефоне и компьютере.
 */
const TRIGGER = "hover:bg-fill";

/**
 * Второстепенные действия экрана за кнопкой «три точки». Телефон — шторка со списком, компьютер — выпадающее меню
 * Radix (стрелки, Enter, Home/End, поиск по первой букве, Esc, фокус возвращается на кнопку) на толстом стекле
 * `glass-thick`: появляется из кнопки (transform-origin — точка триггера) масштабом 0,96 → 1 и проявлением, пружина без
 * отскока, закрывается тем же путём; при `prefers-reduced-motion` — только проявление. Не для главного действия экрана.
 */
export function Menu({ label, items, device, triggerRef }: MenuProps) {
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion() ?? false;
  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      aria-label={label}
      className={cn("inline-flex size-control min-h-control shrink-0 cursor-pointer items-center justify-center rounded-full text-ink pressable", TRIGGER)}
    >
      <Ellipsis aria-hidden className="size-6" strokeWidth={1.75} />
    </button>
  );

  if (device === "mobile") {
    return (
      <Sheet trigger={trigger} title={label} open={open} onOpenChange={setOpen}>
        {/* -mx-3: текст пунктов на одной линии с заголовком шторки, подсветка нажатия выходит за неё на 12 px. */}
        <ul className="-mx-3 flex flex-col">
          {items.map((item, index) => {
            const className = cn(ITEM_BASE, "min-h-control rounded-field px-3 py-3 active:bg-fill-strong", toneClass(item.tone));
            return (
              <li key={`${index}-${item.label}`}>
                {item.href ? (
                  <Link href={item.href} className={className} onClick={() => setOpen(false)}>
                    <ItemText item={item} />
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={className}
                    onClick={() => {
                      setOpen(false);
                      item.onSelect?.();
                    }}
                  >
                    <ItemText item={item} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </Sheet>
    );
  }

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <AnimatePresence>
        {open && (
          <DropdownMenu.Portal forceMount>
            <DropdownMenu.Content forceMount asChild align="end" side="bottom" sideOffset={8} collisionPadding={16} aria-label={label}>
              <motion.div
                className="glass-thick z-50 max-w-80 min-w-56 origin-(--radix-dropdown-menu-content-transform-origin) rounded-card p-2 text-body text-ink outline-none"
                {...presence(reduced, { scale: 0.96 })}
              >
                {items.map((item, index) => {
                  const className = cn(ITEM_BASE, "min-h-control-sm cursor-pointer rounded-field px-4 py-2 outline-none data-highlighted:bg-fill-strong", toneClass(item.tone));
                  return (
                    <DropdownMenu.Item
                      key={`${index}-${item.label}`}
                      asChild
                      onSelect={() => {
                        if (!item.href) item.onSelect?.();
                      }}
                    >
                      {item.href ? (
                        <Link href={item.href} className={className}>
                          <ItemText item={item} />
                        </Link>
                      ) : (
                        <button type="button" className={className}>
                          <ItemText item={item} />
                        </button>
                      )}
                    </DropdownMenu.Item>
                  );
                })}
              </motion.div>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        )}
      </AnimatePresence>
    </DropdownMenu.Root>
  );
}
