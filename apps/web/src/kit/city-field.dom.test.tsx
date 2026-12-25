// @vitest-environment jsdom
import axe from "axe-core";
import { act, useState } from "react";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { SUGGESTED_CITIES } from "@/modules/requests/client";
import { CityField, type CityFieldProps } from "./CityField";
import { FIX_PAUSE_MS } from "./fix-hint";
import { edit, hydrate, mount, press, type Mounted } from "./test-utils";

const t = ru.app.kit.cityList;

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  delete document.documentElement.dataset.device;
});

const input = () => document.querySelector<HTMLInputElement>('input[name="city"]')!;
const arrow = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${t.open}"]`)!;
const quick = (city: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((el) => el.textContent === city);
const hints = () => document.querySelector<HTMLElement>(`[role="listbox"][aria-label="${t.matches}"]`);
const full = () => document.querySelector<HTMLElement>(`[role="listbox"][aria-label="${t.title}"]`);
const rows = (list: HTMLElement | null) => (list ? [...list.querySelectorAll<HTMLElement>('[role="option"]')] : []);
const names = () => rows(hints()).map((el) => el.textContent);
const activeRow = () => document.getElementById(input().getAttribute("aria-activedescendant") ?? "")?.textContent;

const onChange = vi.fn();
const onInput = vi.fn();
afterEach(() => {
  onChange.mockClear();
  onInput.mockClear();
});

/** Экран держит город у себя; `onInput` формы — то, от чего форма снимает ошибку поля. */
function Screen({ start = "", ...props }: Partial<CityFieldProps> & { start?: string }) {
  const [city, setCity] = useState(start);
  return (
    <form onInput={(event) => onInput((event.target as HTMLInputElement).name)}>
      <CityField
        label="Город"
        name="city"
        suggestions={SUGGESTED_CITIES}
        value={city}
        onChange={(next) => {
          onChange(next);
          setCity(next);
        }}
        {...props}
      />
      <input aria-label="Другое поле" />
      <button type="button" aria-label="Черновик" onClick={() => setCity("Кара")} />
    </form>
  );
}
const render = (props: Partial<CityFieldProps> & { start?: string } = {}) => {
  mounted = mount(<Screen {...props} />);
};
const type = (text: string) => {
  act(() => input().focus());
  edit(input(), text);
};
/** Город выбран одним событием: его видят и экран, и форма. */
const expectPicked = (city: string) => {
  expect(onChange.mock.calls).toEqual([[city]]);
  expect(onInput.mock.calls).toEqual([["city"]]);
  expect(input().value).toBe(city);
  expect(new FormData(document.querySelector("form")!).get("city")).toBe(city);
};

describe("CityField: обрывок или опечатка", () => {
  const fix = () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((el) => el.textContent?.startsWith("Возможно"));
  const onSubmit = vi.fn((event: Event) => event.preventDefault());
  /** Отправка формы, как её видит экран: обработчик React у корня. */
  const send = () => {
    document.addEventListener("submit", onSubmit, { once: true });
    act(() => void document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    document.removeEventListener("submit", onSubmit);
  };
  afterEach(() => onSubmit.mockClear());

  it("первая отправка останавливается и переспрашивает, вторая без выбора уходит как есть", () => {
    render({ start: "Кораганда" });
    expect(fix()).toBeUndefined();
    send();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(fix()?.textContent).toBe(t.suggest("Караганда"));
    send();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("нажатие подставляет город одним событием; клавиатура телефона не выезжает", () => {
    render({ start: "Кар" });
    send();
    act(() => fix()!.click());
    expectPicked("Караганда");
    expect(fix()).toBeUndefined();
    expect(document.activeElement).not.toBe(input());
    send();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("пауза в наборе: опечатку переспрашивают сразу, обрывок — когда список подсказок закрыт", () => {
    vi.useFakeTimers();
    try {
      render();
      type("Кораганда");
      expect(fix()).toBeUndefined();
      act(() => void vi.advanceTimersByTime(FIX_PAUSE_MS));
      expect(fix()?.textContent).toBe(t.suggest("Караганда"));
      edit(input(), "Кара");
      expect(fix()).toBeUndefined();
      act(() => void vi.advanceTimersByTime(FIX_PAUSE_MS));
      expect(names()).toEqual(["Караганда"]);
      expect(fix()).toBeUndefined();
      act(() => input().blur());
      expect(fix()).toBeUndefined();
      act(() => void vi.advanceTimersByTime(FIX_PAUSE_MS));
      expect(fix()?.textContent).toBe(t.suggest("Караганда"));
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["Караганда", "г. Караганда", "караганда", "Рудный", "К", ""])("«%s» — вопросов нет, форма уходит сразу", (city) => {
    render({ start: city });
    send();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(fix()).toBeUndefined();
  });
});

describe("CityField: подсказки по мере набора", () => {
  it.each([
    ["ко", ["Кокшетау", "Конаев", "Костанай"]],
    ["КО", ["Кокшетау", "Конаев", "Костанай"]],
    [" шым", ["Шымкент"]],
    ["каме", ["Усть-Каменогорск"]],
    ["усть каме", ["Усть-Каменогорск"]],
    // Середина слова — не начало; не больше пяти строк.
    ["горск", []],
    ["к", ["Караганда", "Кокшетау", "Конаев", "Костанай", "Кызылорда"]],
    ["Рудный", []],
  ])("«%s» → %j", (typed, expected) => {
    render();
    type(typed);
    expect(names()).toEqual(expected);
    expect(input().getAttribute("aria-expanded")).toBe(String(expected.length > 0));
  });

  it("«ё» = «е»", () => {
    render({ suggestions: ["Королёв"] });
    type("Королев");
    expect(names()).toEqual(["Королёв"]);
  });

  it("без букв, без фокуса и при точном совпадении списка нет", () => {
    render({ start: "Кара" });
    expect(hints()).toBeNull();
    act(() => input().focus());
    expect(names()).toEqual(["Караганда"]);
    edit(input(), "Караганда");
    expect(hints()).toBeNull();
    edit(input(), "  ");
    expect(hints()).toBeNull();
  });

  it("уход фокуса и Esc прячут список, следующая буква показывает снова; введённое остаётся", () => {
    render();
    type("ко");
    expect(press(input(), "Escape").defaultPrevented).toBe(true);
    expect(hints()).toBeNull();
    expect(input().value).toBe("ко");
    type("кок");
    expect(names()).toEqual(["Кокшетау"]);
    act(() => document.querySelector<HTMLInputElement>('input[aria-label="Другое поле"]')!.focus());
    expect(hints()).toBeNull();
    expect(input().value).toBe("кок");
  });

  it("браузер заполнил поле сам, без фокуса, — подсказок нет", () => {
    render();
    act(() => document.querySelector<HTMLInputElement>('input[aria-label="Другое поле"]')!.focus());
    edit(input(), "алматы");
    expect(input().value).toBe("алматы");
    expect(hints()).toBeNull();
  });

  it("поле и список связаны; разметка проходит проверку доступности", async () => {
    render();
    type("ко");
    expect(input().getAttribute("aria-controls")).toBe(hints()!.id);
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
    press(input(), "ArrowDown");
    // Правило контраста в jsdom не работает: цветов там нет.
    const { violations } = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
  });
});

describe("CityField: выбор", () => {
  it("«шым», ↓, Enter: город выбран, форма не отправлена, фокус остаётся в поле", () => {
    render();
    type("шым");
    onChange.mockClear();
    onInput.mockClear();
    expect(press(input(), "ArrowDown").defaultPrevented).toBe(true);
    expect(activeRow()).toBe("Шымкент");
    expect(press(input(), "Enter").defaultPrevented).toBe(true);
    expectPicked("Шымкент");
    expect(hints()).toBeNull();
    expect(document.activeElement).toBe(input());
  });

  it("первая строка сама не выделена: Enter без ↓ отправляет форму с тем, что набрано", () => {
    render();
    type("шым");
    expect(rows(hints()).some((el) => el.getAttribute("aria-selected") === "true")).toBe(false);
    expect(press(input(), "Enter").defaultPrevented).toBe(false);
    expect(input().value).toBe("шым");
  });

  it("↑ и ↓ ходят по кругу, новая буква выделение снимает; без списка стрелки поле не трогает", () => {
    render();
    type("ко");
    press(input(), "ArrowUp");
    expect(activeRow()).toBe("Костанай");
    press(input(), "ArrowDown");
    expect(activeRow()).toBe("Кокшетау");
    press(input(), "ArrowDown");
    expect(activeRow()).toBe("Конаев");
    expect(rows(hints()).map((el) => el.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
    type("кос");
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
    type("Рудный");
    expect(press(input(), "ArrowDown").defaultPrevented).toBe(false);
  });

  it("нажатие на строку: фокус из поля не уходит (список не спрячется раньше нажатия), город выбран", () => {
    render();
    type("ко");
    onChange.mockClear();
    onInput.mockClear();
    const row = rows(hints())[1];
    for (const name of ["pointerdown", "mousedown"]) {
      const event = new MouseEvent(name, { bubbles: true, cancelable: true });
      act(() => void row.dispatchEvent(event));
      expect(event.defaultPrevented, name).toBe(true);
    }
    act(() => row.click());
    expectPicked("Конаев");
    expect(document.activeElement).toBe(input());
  });

  it.each([undefined, "mobile"])("стрелка открывает полный список (устройство: %s): выбранный помечен, фокус после выбора — на стрелке", (device) => {
    if (device) document.documentElement.dataset.device = device;
    render({ start: "Караганда" });
    act(() => arrow().click());
    expect(arrow().getAttribute("aria-expanded")).toBe("true");
    expect(arrow().getAttribute("aria-controls")).toBe(full()!.id);
    expect(rows(full()).map((el) => el.textContent)).toEqual(SUGGESTED_CITIES);
    expect(document.activeElement?.textContent).toBe("Караганда");
    act(() => rows(full())[0].click());
    expectPicked("Алматы");
    expect(arrow().getAttribute("aria-expanded")).toBe("false");
    // В поле на телефоне выехала бы клавиатура. Из шторки фокус возвращает она сама — после закрытия.
    if (!device) expect(document.activeElement).toBe(arrow());
  });

  it("быстрая кнопка: город выбран, кнопки исчезли, а фокус не потерялся", () => {
    render({ error: "Укажите город" });
    act(() => {
      quick("Астана")!.focus();
      quick("Астана")!.click();
    });
    expectPicked("Астана");
    expect(quick("Астана")).toBeUndefined();
    expect(document.activeElement).toBe(arrow());
    // Город сменил сам экран, фокус не в поле — подсказкам взяться неоткуда.
    act(() => document.querySelector<HTMLButtonElement>('button[aria-label="Черновик"]')!.click());
    expect(input().value).toBe("Кара");
    expect(hints()).toBeNull();
  });
});

describe("CityField: набранное не теряется", () => {
  it("город, набранный до гидратации, доходит до экрана одним onChange", () => {
    mounted = hydrate(<Screen />, () => {
      input().value = "Караганда";
    });
    expect(onChange.mock.calls).toEqual([["Караганда"]]);
    act(() => input().focus());
    expect(input().value).toBe("Караганда");
  });

  it("фокус, стоявший на стрелке до гидратации, с неё не слетает", () => {
    mounted = hydrate(<Screen />, () => arrow().focus());
    expect(document.activeElement).toBe(arrow());
  });

  it("перерисовка между обработчиками события набранную букву не стирает", () => {
    render();
    // Так в браузере: между обработчиками выполняются микрозадачи (см. picker.dom.test.tsx).
    document.querySelector("form")!.parentElement!.firstElementChild!.addEventListener("input", () => flushSync(() => {}));
    type("к");
    expect(onChange.mock.calls).toEqual([["к"]]);
    expect(input().value).toBe("к");
  });
});
