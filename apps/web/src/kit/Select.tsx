"use client";

import { ChevronDown } from "lucide-react";
import { useRef } from "react";
import { kit } from "@/i18n/ru/app/kit";
import { cn } from "./cn";
import { PickerField, PickerIcon, PickerList, useNativeValue, usePickerWindow, writeNative, type PickerFieldBase, type PickerOption } from "./picker";

export type SelectOption = PickerOption;

export type SelectProps = PickerFieldBase & {
  options: readonly SelectOption[];
  /** Текст пустого выбора («Выберите категорию»). Есть — в списке нет пустой строки, у поля вид подсказки. */
  placeholder?: string;
  /** Пустой выбор — настоящий вариант («Любой», «Не выбрано»): строка в списке, значение `""`. */
  emptyLabel?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
};

/**
 * Выбор одного варианта из списка: поле-кнопка и окно со списком (телефон — шторка). Значение хранит нативный `<select>` под
 * кнопкой: он уходит в форму под своим `name`, работает до гидратации и после `form.reset()`. Клиентский компонент.
 */
export function Select({ options, placeholder, emptyLabel, value, defaultValue = "", onChange, ...field }: SelectProps) {
  const ref = useRef<HTMLSelectElement>(null);
  const state = usePickerWindow();
  const rows = emptyLabel === undefined ? options : [{ value: "", label: emptyLabel }, ...options];
  const natives = emptyLabel === undefined && placeholder !== undefined ? [{ value: "", label: placeholder }, ...options] : rows;
  // Как у нативного списка: такого варианта нет — выбран первый неотключённый.
  const initial = (natives.find((option) => option.value === defaultValue) ?? natives.find((option) => !option.disabled))?.value ?? "";
  const current = useNativeValue(ref, { value, initial, onChange });
  const chosen = rows.find((option) => option.value === current);

  return (
    <PickerField
      {...field}
      state={state}
      nativeRef={ref}
      text={chosen?.label ?? placeholder ?? kit.select.placeholder}
      empty={!chosen}
      panelClassName="w-(--radix-popover-trigger-width) min-w-60"
      tabCloses
      panel={
        <PickerList
          id={state.panelId}
          label={field.label}
          options={rows}
          value={current}
          onPick={(next) => {
            if (ref.current) writeNative(ref.current, next);
            state.close();
          }}
        />
      }
    >
      {({ className, ...native }) => (
        <>
          <select
            {...native}
            ref={ref}
            {...(value === undefined ? { defaultValue } : { value })}
            onChange={(event) => onChange?.(event.currentTarget.value)}
            className={cn(className, "appearance-none [&>option]:text-ink", emptyLabel === undefined && "has-[option[value='']:checked]:text-muted")}
          >
            {/* Пустой вариант не отключён: отключённый выбранный браузер не кладёт в форму. */}
            {natives.map((option) => (
              <option key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            ))}
          </select>
          <PickerIcon icon={ChevronDown} />
        </>
      )}
    </PickerField>
  );
}
