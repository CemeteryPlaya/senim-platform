"use client";

import { ChevronDown } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from "react";
import { kit } from "@/i18n/ru/app/kit";
import { plainCity } from "@/platform/city-key";
import { Button } from "./Button";
import { cn } from "./cn";
import { suggestCity } from "./field-logic";
import { InputField, type FieldProps } from "./fields";
import { FixHint, useFixHint } from "./fix-hint";
import { optionClass, PickerList, PickerWindow, useNativeValue, usePickerWindow, writeNative, type PickerWindowState } from "./picker";

export type CityFieldProps = FieldProps & {
  value: string;
  onChange: (value: string) => void;
  /** Города для подсказки; свой город вводится свободно. */
  suggestions: readonly string[];
  maxLength?: number;
  /** Сколько первых городов показать кнопками под пустым полем (на телефоне — одно касание вместо набора); по умолчанию три. */
  quick?: number;
  /** `off` — где город не адрес самого человека: автозаполнение легло бы поверх подсказок. */
  autoComplete?: "off" | "address-level2";
};

const t = kit.cityList;

const MAX_HINTS = 5;

/** Слова названия для сравнения по началу слова: «Усть-Каменогорск» находится и по «каме», «Караганда» — и по «Қара». */
const words = (text: string) => ` ${plainCity(text)}`;

/** Фокус остаётся в поле: иначе его уход спрятал бы подсказки раньше нажатия, а на телефоне — и клавиатуру. */
const keepFocus = (event: PointerEvent | MouseEvent) => event.preventDefault();

type AllCitiesProps = {
  state: PickerWindowState;
  /** Поле, под которым встаёт окно на компьютере. */
  field: RefObject<HTMLInputElement | null>;
  suggestions: readonly string[];
  value: string;
  onPick: (city: string) => void;
};

/** Стрелка в поле и окно со всеми городами. */
function AllCities({ state, field, suggestions, value, onPick }: AllCitiesProps) {
  const { opened, buttonRef, panelId, toggle, close } = state;
  return (
    <PickerWindow
      state={state}
      label={t.title}
      anchor={field}
      className="w-(--radix-popover-trigger-width) min-w-60"
      tabCloses
      button={
        <button
          ref={buttonRef}
          type="button"
          aria-label={t.open}
          aria-haspopup="dialog"
          aria-expanded={opened !== false}
          aria-controls={opened ? panelId : undefined}
          onClick={(event) => {
            event.currentTarget.focus();
            toggle(opened === false);
          }}
          className="inline-flex size-control min-h-control cursor-pointer items-center justify-center rounded-control text-muted pressable hover:text-ink"
        >
          <ChevronDown aria-hidden className="size-5" />
        </button>
      }
    >
      <PickerList
        id={panelId}
        label={t.title}
        options={suggestions.map((city) => ({ value: city, label: city }))}
        value={value}
        onPick={(city) => {
          onPick(city);
          close();
        }}
      />
    </PickerWindow>
  );
}

/**
 * Поле «Город»: обычный ввод с подсказками по мере набора (слой под рамкой: до пяти городов, у которых слово начинается с
 * набранного), кнопкой со стрелкой в поле — она открывает весь список тем же окном, что `Select`, — и кнопками частых
 * городов под пустым полем. Обрывок или опечатку («Кар», «Кораганда») поле не запрещает, а переспрашивает: «Возможно,
 * Караганда?» (`suggestCity`, `useFixHint`). Любой выбор пишется в поле событием `input`, как набор: от него идут и `onChange`, и снятие
 * ошибки формы. Значение — строка как есть: проверяет схема действия. Клиентский компонент.
 */
export function CityField({ value, onChange, suggestions, maxLength, quick = 3, autoComplete = "address-level2", ...field }: CityFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const state = usePickerWindow();
  const [hinting, setHinting] = useState(false);
  const [active, setActive] = useState(-1);
  // Ради набранного до гидратации: первая же перерисовка стёрла бы его.
  useNativeValue(input, { value, initial: "", onChange });

  const query = value.trim();
  // Точное совпадение — вместе с регистром: «алматы» ещё стоит заменить на «Алматы».
  const hints = hinting && query !== "" && !suggestions.includes(query) ? suggestions.filter((city) => words(city).includes(words(query))).slice(0, MAX_HINTS) : [];
  const open = hints.length > 0;
  const optionId = (index: number) => `${listId}-${index}`;

  const pick = (city: string) => {
    if (input.current) writeNative(input.current, city);
    setHinting(false);
  };
  /** Выбор кнопкой под полем: она исчезает вместе с фокусом; в поле его не ставим — на телефоне выехала бы клавиатура. */
  const pickBelow = (city: string) => {
    pick(city);
    state.buttonRef.current?.focus();
  };

  const fix = useFixHint({ input, value, suggest: (typed) => suggestCity(typed, suggestions), ready: !open, onAsk: () => setHinting(false) });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (event.key === "ArrowDown") setActive((active + 1) % hints.length);
    else if (event.key === "ArrowUp") setActive((active <= 0 ? hints.length : active) - 1);
    // Без выделенной строки Enter отправляет форму, как в обычном поле.
    else if (event.key === "Enter" && active >= 0) pick(hints[active]);
    else if (event.key === "Escape") setHinting(false);
    else return;
    event.preventDefault();
  };

  return (
    <InputField
      {...field}
      ref={input}
      value={value}
      onChange={(event) => {
        // Автозаполнение браузера правит поле и без фокуса: подсказки некому закрыть.
        setHinting(document.activeElement === event.currentTarget);
        setActive(-1);
        onChange(event.currentTarget.value);
      }}
      onFocus={() => setHinting(true)}
      onBlur={() => setHinting(false)}
      onKeyDown={onKeyDown}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
      maxLength={maxLength}
      autoComplete={autoComplete}
      autoCapitalize="words"
      autoCorrect="off"
      spellCheck={false}
      layer={
        open && (
          <div role="listbox" id={listId} aria-label={t.matches} className="absolute inset-x-0 top-full z-30 mt-2 flex flex-col rounded-card bg-raised p-2 text-body text-ink shadow-overlay outline-hidden">
            {hints.map((city, index) => (
              <div
                key={city}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                onPointerDown={keepFocus}
                onMouseDown={keepFocus}
                onClick={() => pick(city)}
                className={cn(optionClass, index === active && "outline-2 -outline-offset-2 outline-focus")}
              >
                {city}
              </div>
            ))}
          </div>
        )
      }
      trailing={<AllCities state={state} field={input} suggestions={suggestions} value={query} onPick={pick} />}
      after={
        query === "" ? (
          quick > 0 && (
            <div className="flex flex-wrap gap-2">
              {suggestions.slice(0, quick).map((city) => (
                <Button key={city} variant="secondary" size="sm" onClick={() => pickBelow(city)}>
                  {city}
                </Button>
              ))}
            </div>
          )
        ) : suggestions.includes(query) ? undefined : (
          <FixHint text={fix && !open ? t.suggest(fix) : null} onAccept={() => fix && pickBelow(fix)} />
        )
      }
    />
  );
}
