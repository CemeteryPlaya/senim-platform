"use client";

import { Check, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Popover as PopoverPrimitive } from "radix-ui";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "./cn";
import { borderFor, controlClass, describedBy, ErrorText, labelClass, useFieldIds, type FieldProps } from "./fields";
import { presence } from "./motion";
import { Sheet } from "./Sheet";

/*
 * Общее у полей с окном выбора (`Select`, `DateField`, `CityField`); из `@/kit` не выходит.
 *
 * Источник значения — нативный `<select>` или `<input type="date">`: сервер отдаёт его обычным полем, и форма работает до
 * гидратации. После неё он невидим, но остаётся в форме, а на его месте — кнопка того же вида, открывающая своё окно.
 */

type NativeElement = HTMLInputElement | HTMLSelectElement;

const never = () => () => {};

/** Сервер и гидратация — `false`, дальше — `true`. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}

/**
 * Записывает значение так, будто его выбрал человек: `onChange` и снятие ошибки формы идут от событий. Сеттер — прототипа:
 * обычное присваивание обновило бы трекер React, и `onChange` даты не сработал бы. То же значение — событий нет.
 */
export function writeNative(el: NativeElement, value: string): void {
  if (el.value === value) return;
  const prototype = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Значение записано без `input` и `change` — подпись кнопки пора перечитать. */
const SYNC = "kit-sync";

type NativeValue = {
  /** Управляемое поле — значение экрана. */
  value: string | undefined;
  /** Что стоит в нативном элементе без выбора человека. */
  initial: string;
  onChange: ((value: string) => void) | undefined;
};

/** Значение поля — то, что лежит в нативном элементе (у управляемого — `value`), и то, чего React с ним не делает сам. */
export function useNativeValue(ref: RefObject<NativeElement | null>, { value, initial, onChange }: NativeValue): string {
  const expected = value ?? initial;
  const touched = useRef(false);
  // На экране, открытом переходом, раннего выбора не бывает: там `useHydrated` сразу `true`.
  const started = useRef(useHydrated());

  // Обычное присваивание, а не `writeNative`: событий быть не должно, а трекер React обязан узнать о новом значении —
  // иначе следующий выбор прежней даты не дал бы `onChange`.
  const restore = useEffectEvent(() => {
    const el = ref.current;
    if (!el) return;
    el.value = expected;
    el.dispatchEvent(new Event(SYNC));
  });
  const adoptEarlyChoice = useEffectEvent(() => {
    const el = ref.current;
    if (!el || el.value === expected) return;
    touched.current = true;
    onChange?.(el.value);
  });

  useLayoutEffect(() => {
    // Выбранное до гидратации React не сообщает, а следующей отрисовкой молча вернул бы прежнее.
    if (!started.current) adoptEarlyChoice();
    // Начальное значение сменилось (мягкая навигация): у готового элемента React меняет только атрибут, а у списка — ничего.
    else if (value === undefined && !touched.current) restore();
    started.current = true;
  }, [initial, value]);

  useEffect(() => {
    const el = ref.current;
    const form = el?.form;
    const onInput = () => {
      touched.current = true;
    };
    // Событие приходит до сброса полей. React сбрасывает форму и сам — после действия `<form action>`; управляемый список
    // при этом теряет значение, поэтому возвращаем и его.
    const onReset = (event: Event) => {
      setTimeout(() => {
        if (event.defaultPrevented) return;
        touched.current = false;
        restore();
      }, 0);
    };
    el?.addEventListener("input", onInput);
    form?.addEventListener("reset", onReset);
    return () => {
      el?.removeEventListener("input", onInput);
      form?.removeEventListener("reset", onReset);
    };
  }, [ref]);

  const subscribe = useCallback(
    (notify: () => void) => {
      const el = ref.current;
      const types = ["input", "change", SYNC];
      for (const type of types) el?.addEventListener(type, notify);
      return () => {
        for (const type of types) el?.removeEventListener(type, notify);
      };
    },
    [ref],
  );
  return useSyncExternalStore(
    subscribe,
    // Управляемое поле за событием не перерисовываем: React вернул бы в элемент прежнее `value` раньше, чем вызовет `onChange`.
    () => value ?? ref.current?.value ?? initial,
    () => expected,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Окно
// ---------------------------------------------------------------------------------------------------------------------

/** Открыто ли окно и какое: шторка на телефоне, поповер на компьютере. */
type Opened = false | "popover" | "sheet";

export type PickerWindowState = {
  opened: Opened;
  buttonRef: RefObject<HTMLButtonElement | null>;
  /** `id` списка или сетки внутри окна — для `aria-controls` кнопки. */
  panelId: string;
  /** Которое по счёту открытие: содержимое окна каждый раз новое, даже если прежнее ещё не догасло. */
  turn: number;
  toggle: (open: boolean) => void;
  /** Закрыть и вернуть фокус на кнопку. */
  close: () => void;
};

export function usePickerWindow(): PickerWindowState {
  const [opened, setOpened] = useState<Opened>(false);
  const [turn, setTurn] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  return {
    opened,
    buttonRef,
    panelId,
    turn,
    toggle: (open) => {
      if (open) setTurn((n) => n + 1);
      // Устройство ставит сервер на `<html>`; читаем в момент открытия, чтобы не требовать его пропом у каждого поля.
      setOpened(open && (document.documentElement.dataset.device === "mobile" ? "sheet" : "popover"));
    },
    close: () => {
      setOpened(false);
      // Сразу, а не после анимации: иначе возврат отнял бы фокус у следующего поля. Из шторки фокус возвращает она сама:
      // пока она не закрылась, фокус в ней заперт.
      if (opened === "popover") buttonRef.current?.focus();
    },
  };
}

/**
 * Фокус при открытии — на выбранной строке или дне (в окне у них одних `tabindex="0"`), прокрутка — к ней же. Не
 * `scrollIntoView`: окно в этот момент ещё за краем экрана, и он сдвинул бы страницу.
 */
function focusCurrent(panel: HTMLElement): void {
  const target = panel.querySelector<HTMLElement>('[tabindex="0"]') ?? panel;
  target.focus({ preventScroll: true });
  // В следующем кадре: сколько места у поповера, Radix считает уже после открытия.
  requestAnimationFrame(() => {
    for (let box = target.parentElement; box && panel.contains(box); box = box.parentElement) {
      if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
      box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - target.clientHeight) / 2;
      return;
    }
  });
}

const focusOnOpen = (event: Event) => {
  event.preventDefault();
  focusCurrent(event.currentTarget as HTMLElement);
};

/** Клавиша, открывшая окно, ещё нажата: фокус уже на строке или дне, и её автоповтор выбрал бы их раньше, чем человек увидел окно. */
const ignoreHeldKey = (event: KeyboardEvent) => {
  if (!event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  event.stopPropagation();
};

export type PickerWindowProps = {
  state: PickerWindowState;
  /** Имя окна: заголовок шторки, `aria-label` поповера. */
  label: string;
  /** Кнопка окна с `ref={state.buttonRef}`; открывает и закрывает окно сама. */
  button: ReactElement;
  /** Элемент, по которому поповер берёт место и ширину, если не по кнопке. */
  anchor?: RefObject<HTMLElement | null>;
  /** Ширина поповера. */
  className: string;
  /** Tab закрывает поповер и уводит на следующее поле, как у нативного списка. Без него Tab ходит внутри по кругу. */
  tabCloses?: boolean;
  children: ReactNode;
};

/**
 * Окно выбора: телефон — шторка, компьютер — немодальный поповер под полем (мало места — над ним). Кнопка — без
 * `Trigger` из Radix: на телефоне он не знал бы, что окно открыто, а со своим якорем после первой отрисовки пересоздавал бы
 * её, и фокус терялся бы.
 */
export function PickerWindow({ state, label, button, anchor, className, tabCloses = false, children }: PickerWindowProps) {
  const { opened, buttonRef, turn, toggle, close } = state;
  const reduced = useReducedMotion() ?? false;
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    // Окно открыли снова раньше, чем оно догасло: для Radix оно не новое, и фокус в него он не поставит.
    if (opened === "popover" && panelRef.current) focusCurrent(panelRef.current);
  }, [opened, turn]);

  const leaveByTab = (event: KeyboardEvent) => {
    if (event.key !== "Tab") return;
    // До FocusScope: он вернул бы фокус в начало окна. Отменять Tab нельзя — с кнопки браузер сам уйдёт на следующее поле.
    event.stopPropagation();
    close();
  };

  return (
    <>
      <PopoverPrimitive.Root open={opened === "popover"} onOpenChange={toggle} modal={false}>
        <PopoverPrimitive.Anchor virtualRef={anchor ?? buttonRef} />
        {button}
        <AnimatePresence>
          {opened === "popover" && (
            <PopoverPrimitive.Portal forceMount>
              <PopoverPrimitive.Content
                ref={panelRef}
                forceMount
                asChild
                side="bottom"
                align="start"
                sideOffset={8}
                collisionPadding={16}
                aria-label={label}
                onOpenAutoFocus={focusOnOpen}
                onCloseAutoFocus={(event) => event.preventDefault()}
                onInteractOutside={(event) => {
                  // Нажатие на свою кнопку закрывает окно она сама: иначе оно закрылось бы и тут же открылось.
                  if (buttonRef.current?.contains(event.target as Node)) event.preventDefault();
                }}
                onEscapeKeyDown={(event) => {
                  // Окно ещё гаснет, а человек уже в другом поле — Esc там фокус не отнимает.
                  if (event.target instanceof Element && event.target.closest('[role="dialog"]')) buttonRef.current?.focus();
                }}
              >
                <motion.div
                  className={cn(
                    "z-50 flex max-h-(--radix-popover-content-available-height) max-w-(--radix-popover-content-available-width) origin-(--radix-popover-content-transform-origin) flex-col rounded-card bg-raised text-body text-ink shadow-overlay outline-hidden",
                    className,
                  )}
                  {...presence(reduced, { scale: 0.96 })}
                >
                  <div key={turn} className="flex min-h-0 flex-col" onKeyDownCapture={ignoreHeldKey} onKeyDown={tabCloses ? leaveByTab : undefined}>
                    {children}
                  </div>
                </motion.div>
              </PopoverPrimitive.Content>
            </PopoverPrimitive.Portal>
          )}
        </AnimatePresence>
      </PopoverPrimitive.Root>
      <Sheet open={opened === "sheet"} onOpenChange={toggle} title={label} onOpenAutoFocus={focusOnOpen} returnFocusTo={buttonRef}>
        <div key={turn} onKeyDownCapture={ignoreHeldKey}>
          {children}
        </div>
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Поле
// ---------------------------------------------------------------------------------------------------------------------

/** Значок поля справа, на одной линии со стрелкой поля «Город» (14 px); нажатие проходит сквозь него. */
export function PickerIcon({ icon: Icon }: { icon: LucideIcon }) {
  return <Icon aria-hidden className="pointer-events-none absolute top-1/2 right-3.5 size-5 -translate-y-1/2 text-muted" />;
}

/** Свойства нативного элемента, которые знает поле; значение, варианты и границы — у вызывающего. */
export type NativeProps = {
  name: string;
  className: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
  tabIndex?: number;
  "aria-hidden"?: true;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
};

/** Общие пропсы `Select` и `DateField`. */
export type PickerFieldBase = FieldProps & {
  required?: boolean;
  disabled?: boolean;
  id?: string;
  "aria-describedby"?: string;
  className?: string;
};

export type PickerFieldProps = PickerFieldBase & {
  state: PickerWindowState;
  nativeRef: RefObject<NativeElement | null>;
  /** Нативный элемент и значок поля. */
  children: (props: NativeProps, hydrated: boolean) => ReactNode;
  /** Что стоит в поле; `empty` — подсказка пустого выбора (цвет `muted`). */
  text: string;
  empty: boolean;
  /** Содержимое окна. */
  panel: ReactNode;
  panelClassName: string;
  tabCloses?: boolean;
  /** Строка под полем и ошибкой. */
  after?: ReactNode;
};

const OPEN_KEYS = ["Enter", " ", "ArrowDown", "ArrowUp"];

/** Подпись, кнопка с окном, нативный элемент под ней и ошибка. */
export function PickerField({
  label,
  name,
  error,
  required,
  disabled,
  id: explicitId,
  "aria-describedby": hint,
  className,
  state,
  nativeRef,
  children,
  text,
  empty,
  panel,
  panelClassName,
  tabCloses,
  after,
}: PickerFieldProps) {
  const { id, errorId } = useFieldIds(explicitId, error);
  const { opened, buttonRef, panelId, toggle } = state;
  const hydrated = useHydrated();

  useLayoutEffect(() => {
    if (hydrated && nativeRef.current && document.activeElement === nativeRef.current) buttonRef.current?.focus({ preventScroll: true });
  }, [hydrated, nativeRef, buttonRef]);

  const look = cn(controlClass, "pr-10", borderFor(Boolean(error)), className);
  const describes = describedBy(hint, errorId);
  const native: NativeProps = hydrated
    ? // Без `required`: проверка браузера ставила бы подсказку и фокус на невидимый элемент.
      { name, disabled, tabIndex: -1, "aria-hidden": true, className: "pointer-events-none absolute inset-0 h-control w-full opacity-0" }
    : { name, disabled, required, id, "aria-invalid": error ? true : undefined, "aria-describedby": describes, className: cn(look, "h-control") };

  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={id}
        className={labelClass}
        onClick={
          hydrated
            ? (event) => {
                // Кнопке подпись передала бы нажатие, и окно открылось бы; у нативного поля подпись только ставит фокус.
                event.preventDefault();
                buttonRef.current?.focus();
              }
            : undefined
        }
      >
        {label}
      </label>
      <div className="relative">
        {hydrated && (
          <PickerWindow
            state={state}
            label={label}
            className={panelClassName}
            tabCloses={tabCloses}
            button={
              <button
                ref={buttonRef}
                type="button"
                id={id}
                role="combobox"
                aria-haspopup="dialog"
                aria-expanded={opened !== false}
                aria-controls={opened ? panelId : undefined}
                aria-required={required || undefined}
                aria-invalid={error ? true : undefined}
                aria-describedby={describes}
                data-field={name}
                disabled={disabled}
                // Safari нажатием фокус на кнопку не ставит — после закрытия ему было бы некуда вернуться.
                onClick={(event) => {
                  event.currentTarget.focus();
                  toggle(opened === false);
                }}
                onKeyDown={(event) => {
                  if (!OPEN_KEYS.includes(event.key)) return;
                  event.preventDefault();
                  // Клавишей, ещё нажатой после выбора, окно снова не открываем.
                  if (!event.repeat) toggle(true);
                }}
                className={cn(look, "flex min-h-control cursor-pointer items-center py-2 text-left")}
              >
                <span className={cn("min-w-0 break-words", empty && "text-muted")}>{text}</span>
              </button>
            }
          >
            {panel}
          </PickerWindow>
        )}
        {children(native, hydrated)}
      </div>
      <ErrorText id={errorId}>{error}</ErrorText>
      {after}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Список вариантов
// ---------------------------------------------------------------------------------------------------------------------

export type PickerOption = { value: string; label: string; disabled?: boolean };

/** Для сравнения названий: без регистра, «ё» как «е». */
export const fold = (text: string): string => text.toLowerCase().replace(/\u0451/g, "\u0435");

/** Пауза, после которой набор букв начинается заново. */
const TYPING_PAUSE_MS = 700;

/** Строка, к которой ведёт набор букв: одна и та же буква перебирает строки по кругу, слово ищется с текущей. */
function findTyped(options: readonly PickerOption[], active: number, typed: string): number {
  const same = [...typed].every((letter) => letter === typed[0]);
  const query = same ? typed[0] : typed;
  for (let i = 0; i < options.length; i += 1) {
    const index = (active + (same ? 1 : 0) + i + options.length) % options.length;
    if (!options[index].disabled && fold(options[index].label).startsWith(query)) return index;
  }
  return -1;
}

const rowClass = "flex min-h-control shrink-0 items-center justify-between gap-3 rounded-field px-3 py-2 desktop:min-h-10 desktop:py-1.5";

/** Строка списка, которую можно выбрать: телефон 48 px, компьютер 40 px. */
export const optionClass = cn(rowClass, "cursor-pointer active:bg-fill-strong desktop:hover:bg-fill");

export type PickerListProps = {
  id: string;
  /** Имя списка для диктора — подпись поля. */
  label: string;
  options: readonly PickerOption[];
  value: string;
  onPick: (value: string) => void;
};

/** Список вариантов окна: фокус ходит по строкам, у выбранной — галочка. */
export function PickerList({ id, label, options, value, onPick }: PickerListProps) {
  const selected = options.findIndex((option) => option.value === value);
  const [active, setActive] = useState(() => (selected >= 0 && !options[selected].disabled ? selected : options.findIndex((option) => !option.disabled)));
  const typing = useRef({ text: "", at: 0 });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { key } = event;
    const nearest = (from: number, by: 1 | -1) => {
      for (let i = from; i >= 0 && i < options.length; i += by) if (!options[i].disabled) return i;
      return active;
    };
    const now = Date.now();
    const typed = now - typing.current.at > TYPING_PAUSE_MS ? "" : typing.current.text;
    let next: number;
    if (key === "ArrowDown") next = nearest(active + 1, 1);
    else if (key === "ArrowUp") next = nearest(active - 1, -1);
    else if (key === "Home") next = nearest(0, 1);
    else if (key === "End") next = nearest(options.length - 1, -1);
    else if (key === "Enter" || (key === " " && typed === "")) {
      event.preventDefault();
      if (options[active]) onPick(options[active].value);
      return;
    } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      typing.current = { text: typed + fold(key), at: now };
      next = findTyped(options, active, typing.current.text);
    } else return;
    event.preventDefault();
    if (next < 0) return;
    setActive(next);
    const row = event.currentTarget.children[next] as HTMLElement;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  };

  return (
    <div role="listbox" id={id} aria-label={label} onKeyDown={onKeyDown} className="flex min-h-0 flex-col desktop:max-h-90 desktop:scroll-py-2 desktop:overflow-y-auto desktop:rounded-card desktop:p-2 mobile:-mx-3">
      {options.map((option, index) => (
        <div
          key={option.value}
          role="option"
          aria-selected={index === selected}
          aria-disabled={option.disabled || undefined}
          tabIndex={index === active ? 0 : -1}
          onClick={option.disabled ? undefined : () => onPick(option.value)}
          className={cn(option.disabled ? cn(rowClass, "cursor-not-allowed choice-off") : optionClass, "focus-visible:-outline-offset-2", index === selected && "font-medium")}
        >
          <span className="min-w-0 break-words">{option.label}</span>
          {index === selected && <Check aria-hidden className="size-5 shrink-0" />}
        </div>
      ))}
    </div>
  );
}
