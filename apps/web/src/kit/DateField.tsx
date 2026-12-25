"use client";

import { CalendarDays, ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { kit } from "@/i18n/ru/app/kit";
import { todayAstana } from "@/platform/astana";
import { Button } from "./Button";
import { calendarKey, clampDay, formatDay, formatDayFull, formatMonth, monthGrid, monthOf, moveDay, parseDay } from "./calendar";
import { cn } from "./cn";
import { PickerField, PickerIcon, useNativeValue, usePickerWindow, writeNative, type PickerFieldBase } from "./picker";

export type DateFieldProps = PickerFieldBase & {
  /** `YYYY-MM-DD` или `""`. */
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  min?: string;
  max?: string;
  /** Частые сроки — кнопки под полем: одно нажатие вместо календаря; `value: ""` очищает дату. */
  quick?: readonly { label: string; value: string }[];
};

const t = kit.calendar;

type CalendarProps = { id: string; value: string; min?: string; max?: string; clearable: boolean; onPick: (day: string) => void };

/** Месяц в окне: строка месяца и нижний ряд закреплены, прокручивается только сетка (на телефоне её прокручивает шторка). */
function Calendar({ id, value, min, max, clearable, onPick }: CalendarProps) {
  const titleId = useId();
  const [today] = useState(() => todayAstana());
  const [active, setActive] = useState(() => clampDay(value || today, min, max));
  const allowed = (day: string) => clampDay(day, min, max) === day;

  const arrow = (key: "PageUp" | "PageDown", label: string, Icon: LucideIcon) => {
    // Соседний месяц целиком за границей. Не `disabled`: с отключённой кнопки слетел бы фокус.
    const blocked = key === "PageUp" ? min && active.slice(0, 7) <= min.slice(0, 7) : max && active.slice(0, 7) >= max.slice(0, 7);
    return (
      <button
        type="button"
        aria-label={label}
        aria-disabled={blocked ? true : undefined}
        onClick={blocked ? undefined : () => setActive(moveDay(active, key, false, min, max))}
        className={cn("calendar-arrow flex shrink-0 items-center justify-center rounded-full", blocked ? "cursor-not-allowed text-muted opacity-40" : "cursor-pointer text-ink pressable desktop:hover:bg-fill")}
      >
        <Icon aria-hidden className="size-5" />
      </button>
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const key = calendarKey(event.key);
    if (!key) return;
    event.preventDefault();
    const grid = event.currentTarget;
    // Месяц мог смениться: сначала новая сетка, потом фокус на её день.
    flushSync(() => setActive(moveDay(active, key, event.shiftKey, min, max)));
    const day = grid.querySelector<HTMLElement>('[tabindex="0"]');
    day?.focus({ preventScroll: true });
    day?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="flex min-h-0 flex-col desktop:p-card">
      <div className="z-10 flex shrink-0 items-center justify-between gap-1 bg-raised mobile:sticky mobile:top-0">
        {arrow("PageUp", t.prevMonth, ChevronLeft)}
        <div id={titleId} aria-live="polite" className="min-w-0 text-center font-semibold calendar-title">
          {formatMonth(monthOf(active))}
        </div>
        {arrow("PageDown", t.nextMonth, ChevronRight)}
      </div>
      {/* Поля — чтобы прокрутка не обрезала кольцо фокуса у крайних дней. */}
      <div role="grid" id={id} aria-labelledby={titleId} onKeyDown={onKeyDown} className="min-h-0 py-1 desktop:-mx-1 desktop:overflow-y-auto desktop:px-1">
        <div role="row" className="grid grid-cols-7">
          {t.weekdaysShort.map((short, index) => (
            <div key={short} role="columnheader" aria-label={t.weekdays[index]} className="py-1 text-center font-medium text-muted calendar-weekday">
              {short}
            </div>
          ))}
        </div>
        {monthGrid(monthOf(active)).map((week, row) => (
          // Пустая неделя держит высоту окна; диктору она не нужна.
          <div key={row} role="row" aria-hidden={week.every((day) => day === null) || undefined} className="grid grid-cols-7">
            {week.map((day, column) => (
              <div key={column} role="gridcell" aria-selected={day === null ? undefined : day === value} className="min-w-0 calendar-cell">
                {day && (
                  <button
                    type="button"
                    tabIndex={day === active ? 0 : -1}
                    aria-label={formatDayFull(day)}
                    aria-current={day === today ? "date" : undefined}
                    aria-disabled={allowed(day) ? undefined : true}
                    onClick={allowed(day) ? () => onPick(day) : undefined}
                    className={cn("group flex size-full items-center justify-center outline-none", allowed(day) ? "cursor-pointer pressable" : "cursor-not-allowed")}
                  >
                    <span
                      className={cn(
                        "flex items-center justify-center rounded-full tabular-nums calendar-day group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-focus",
                        !allowed(day) ? "font-normal choice-off" : day === today ? "font-semibold" : "font-medium",
                        day === today && "calendar-today",
                        day === value ? "calendar-picked" : allowed(day) && "desktop:group-hover:bg-fill",
                      )}
                    >
                      {Number(day.slice(8))}
                    </span>
                  </button>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
      {(allowed(today) || clearable) && (
        <div className="z-10 flex shrink-0 flex-wrap justify-between bg-raised calendar-foot mobile:sticky mobile:bottom-0">
          {allowed(today) && (
            <Button variant="quiet" size="sm" flush onClick={() => onPick(today)}>
              {t.today}
            </Button>
          )}
          {clearable && (
            <Button variant="quiet" size="sm" flush className="ml-auto" onClick={() => onPick("")}>
              {t.clear}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Дата: поле-кнопка («15 января 2027») и окно с календарём (телефон — шторка). Значение — строка `YYYY-MM-DD` — хранит
 * нативный `<input type="date">` под кнопкой: он уходит в форму под своим `name`, работает до гидратации и после
 * `form.reset()`. «Сегодня» — по Астане. Клиентский компонент.
 */
export function DateField({ value, defaultValue = "", onChange, min, max, quick, ...field }: DateFieldProps) {
  const ref = useRef<HTMLInputElement>(null);
  const state = usePickerWindow();
  const initial = parseDay(defaultValue) ?? "";
  const current = useNativeValue(ref, { value, initial, onChange });
  const day = parseDay(current);
  const write = (next: string) => {
    if (ref.current) writeNative(ref.current, next);
  };

  return (
    <PickerField
      {...field}
      state={state}
      nativeRef={ref}
      // Не дата, набранная до гидратации («0027-01-15»), уйдёт в форму — значит, и видна как есть.
      text={day ? formatDay(day) : current || t.placeholder}
      empty={current === ""}
      panelClassName="calendar-panel"
      panel={
        <Calendar
          id={state.panelId}
          value={day ?? ""}
          min={min}
          max={max}
          clearable={!field.required && current !== ""}
          onPick={(next) => {
            write(next);
            state.close();
          }}
        />
      }
      after={
        quick && (
          <div className="flex flex-wrap gap-2">
            {quick.map((item) => (
              <Button
                key={item.label}
                variant="secondary"
                size="sm"
                disabled={field.disabled}
                aria-pressed={current === item.value}
                onClick={() => write(item.value)}
                // Выбранный срок — с линией, как карточка выбора: у «не спешу» в самом поле ничего не меняется. Высокая
                // контрастность кольцо (тень) убирает — там подчёркивание.
                className="aria-pressed:ring-1 aria-pressed:ring-action aria-pressed:ring-inset forced-colors:aria-pressed:underline"
              >
                {item.label}
              </Button>
            ))}
          </div>
        )
      }
    >
      {(native, hydrated) => (
        <>
          <input {...native} ref={ref} type="date" {...(value === undefined ? { defaultValue: initial } : { value })} {...(hydrated ? {} : { min, max })} onChange={(event) => onChange?.(event.currentTarget.value)} />
          {hydrated && <PickerIcon icon={CalendarDays} />}
        </>
      )}
    </PickerField>
  );
}
