// @vitest-environment jsdom
import axe from "axe-core";
import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateField, type DateFieldProps } from "./DateField";
import { html, mount, press, type Mounted } from "./test-utils";

let mounted: Mounted | null = null;
beforeEach(() => {
  // 14 января 23:30 UTC — в Астане уже 15 января 04:30.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2027, 0, 14, 23, 30) });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  delete document.documentElement.dataset.device;
  vi.useRealTimers();
});

const button = () => document.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
const grid = () => document.querySelector<HTMLElement>('[role="grid"]');
const month = () => document.querySelector<HTMLElement>('[role="dialog"] [aria-live="polite"]')!;
const days = () => [...document.querySelectorAll<HTMLButtonElement>('[role="gridcell"] button')];
const day = (label: string) => days().find((el) => el.getAttribute("aria-label")?.startsWith(label))!;
const named = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((el) => (el.getAttribute("aria-label") ?? el.textContent) === name);
const focused = () => document.activeElement?.getAttribute("aria-label");
const expanded = () => button().getAttribute("aria-expanded");
const sent = () => new FormData(document.querySelector("form")!).get("when");

function render(props: Partial<DateFieldProps> = {}) {
  const onChange = vi.fn();
  mounted = mount(
    <form>
      <DateField label="Желаемая дата" name="when" onChange={onChange} {...props} />
    </form>,
  );
  return onChange;
}
function open(key = "ArrowDown") {
  act(() => button().focus());
  return press(button(), key);
}

describe("DateField: поле и открытие", () => {
  it("пусто — подсказка, заполнено — дата словами", () => {
    render();
    expect(button().textContent).toBe("Выберите дату");
    mounted!.unmount();
    render({ defaultValue: "2027-01-05" });
    expect(button().textContent).toBe("5 января 2027");
  });

  it("границы видны браузеру, пока поле нативное; не дата в значении — пустое поле", () => {
    const out = html(<DateField label="Дата" name="when" min="2027-01-10" max="2027-02-10" defaultValue="2027-02-30" />);
    expect(out).toMatch(/<input[^>]*type="date"[^>]*min="2027-01-10"[^>]*max="2027-02-10"/);
    const onChange = render({ defaultValue: "2027-02-30" });
    expect(button().textContent).toBe("Выберите дату");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("открывается на месяце выбранной даты, фокус — на ней", () => {
    render({ defaultValue: "2026-11-05" });
    open();
    expect(month().textContent).toBe("Ноябрь 2026");
    expect(focused()).toBe("5 ноября 2026, четверг");
  });

  it("пустое — на сегодняшнем дне по Астане, а не по UTC", () => {
    render();
    open();
    expect(month().textContent).toBe("Январь 2027");
    expect(focused()).toBe("15 января 2027, пятница");
  });

  it("сегодня вне границ — на ближайшем разрешённом дне", () => {
    render({ min: "2027-03-10" });
    open();
    expect(month().textContent).toBe("Март 2027");
    expect(focused()).toBe("10 марта 2027, среда");
  });
});

describe("DateField: сетка", () => {
  it("имя — месяц, неделя с понедельника, помечены сегодня и выбранный день, чужих дней нет", () => {
    render({ defaultValue: "2027-01-20" });
    open();
    expect(document.getElementById(grid()!.getAttribute("aria-labelledby")!)).toBe(month());
    expect(button().getAttribute("aria-controls")).toBe(grid()!.id);
    expect([...grid()!.querySelectorAll('[role="columnheader"]')].map((el) => el.textContent)).toEqual(["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]);
    expect(days()).toHaveLength(31);
    expect(days().filter((el) => el.getAttribute("aria-current") === "date").map((el) => el.textContent)).toEqual(["15"]);
    const selected = [...grid()!.querySelectorAll('[role="gridcell"][aria-selected="true"]')];
    expect(selected.map((el) => el.textContent)).toEqual(["20"]);
    // Одна остановка Tab на всю сетку.
    expect(days().filter((el) => el.tabIndex === 0)).toHaveLength(1);
  });

  it("нажатие на день: один onChange, окно закрыто, фокус — на кнопке", () => {
    const onChange = render();
    open();
    act(() => day("22 января").click());
    expect(onChange.mock.calls).toEqual([["2027-01-22"]]);
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button());
    expect(button().textContent).toBe("22 января 2027");
    expect(sent()).toBe("2027-01-22");
  });
});

describe("DateField: клавиши", () => {
  const go = (key: string, init?: KeyboardEventInit) => {
    const event = press(document.activeElement!, key, init);
    expect(event.defaultPrevented, key).toBe(true);
    return focused();
  };

  it("стрелки, Home, End, PageUp, PageDown, с Shift — год; фокус идёт за днём через границу месяца", () => {
    render();
    open();
    expect(go("ArrowRight")).toBe("16 января 2027, суббота");
    expect(go("ArrowDown")).toBe("23 января 2027, суббота");
    expect(go("Home")).toBe("18 января 2027, понедельник");
    expect(go("End")).toBe("24 января 2027, воскресенье");
    expect(go("ArrowUp")).toBe("17 января 2027, воскресенье");
    expect(go("ArrowLeft")).toBe("16 января 2027, суббота");
    expect(go("PageDown")).toBe("16 февраля 2027, вторник");
    expect(month().textContent).toBe("Февраль 2027");
    expect(go("PageUp", { shiftKey: true })).toBe("16 февраля 2026, понедельник");
    expect(expanded()).toBe("true");
  });

  it.each(["desktop", "mobile"])("удержанный Enter до дня не доходит: браузер нажал бы на него (%s)", (device) => {
    document.documentElement.dataset.device = device;
    render();
    open("Enter");
    expect(focused()).toBe("15 января 2027, пятница");
    expect(press(document.activeElement!, "Enter", { repeat: true }).defaultPrevented).toBe(true);
    expect(press(document.activeElement!, "Enter").defaultPrevented).toBe(false);
    expect(expanded()).toBe("true");
  });

  it("Esc закрывает без изменений и возвращает фокус", () => {
    const onChange = render({ defaultValue: "2027-01-20" });
    open();
    go("ArrowRight");
    press(document.activeElement!, "Escape");
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Tab ходит по кругу внутри окна: «‹», «›», день, «Сегодня», «Очистить»", () => {
    render({ defaultValue: "2027-01-20" });
    open();
    const stops = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].filter((el) => el.tabIndex === 0);
    expect(stops.map((el) => el.getAttribute("aria-label") ?? el.textContent)).toEqual(["Предыдущий месяц", "Следующий месяц", "20 января 2027, среда", "Сегодня", "Очистить"]);
    // С дня Tab ведёт браузер: окно не закрывается и действие не отменено.
    expect(press(document.activeElement!, "Tab").defaultPrevented).toBe(false);
    expect(expanded()).toBe("true");
    act(() => named("Очистить")!.focus());
    press(document.activeElement!, "Tab");
    expect(focused()).toBe("Предыдущий месяц");
    press(document.activeElement!, "Tab", { shiftKey: true });
    expect(document.activeElement).toBe(named("Очистить"));
  });
});

describe("DateField: границы", () => {
  it("день раньше min объявлен недоступным и не выбирается, движение в него упирается", () => {
    const onChange = render({ min: "2027-01-15" });
    open();
    expect(day("14 января").getAttribute("aria-disabled")).toBe("true");
    expect(day("15 января").hasAttribute("aria-disabled")).toBe(false);
    act(() => day("14 января").click());
    expect(onChange).not.toHaveBeenCalled();
    expect(expanded()).toBe("true");
    press(day("15 января"), "ArrowLeft");
    expect(focused()).toBe("15 января 2027, пятница");
  });

  it("в прошлом месяце выбирать нечего — стрелка aria-disabled, ничего не меняет, фокус с неё не слетает", () => {
    render({ min: "2027-01-15", max: "2027-02-10", defaultValue: "2027-01-20" });
    open();
    const stop = () => days().filter((el) => el.tabIndex === 0).map((el) => el.textContent);
    const prev = named("Предыдущий месяц")!;
    const next = named("Следующий месяц")!;
    expect(prev.getAttribute("aria-disabled")).toBe("true");
    expect(prev.disabled).toBe(false);
    act(() => {
      prev.focus();
      prev.click();
    });
    expect(month().textContent).toBe("Январь 2027");
    expect(stop()).toEqual(["20"]);
    expect(document.activeElement).toBe(prev);

    expect(next.hasAttribute("aria-disabled")).toBe(false);
    act(() => {
      next.focus();
      next.click();
    });
    expect(month().textContent).toBe("Февраль 2027");
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(next);
    // День для клавиатуры есть и в новом месяце, в пределах границ.
    expect(stop()).toEqual(["10"]);
  });
});

describe("DateField: «Сегодня» и «Очистить»", () => {
  it("«Сегодня» выбирает день по Астане и закрывает окно", () => {
    const onChange = render({ defaultValue: "2027-03-01" });
    open();
    act(() => named("Сегодня")!.click());
    expect(onChange.mock.calls).toEqual([["2027-01-15"]]);
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button());
  });

  it.each([undefined, "2027-01-10"])("сегодня вне границ — кнопки нет (в поле — %s)", (defaultValue) => {
    render({ max: "2027-01-14", defaultValue });
    open();
    expect(named("Сегодня")).toBeUndefined();
  });

  it("«Очистить» — только у необязательного и заполненного; очищает и возвращает фокус на кнопку", () => {
    render();
    open();
    expect(named("Очистить")).toBeUndefined();
    mounted!.unmount();
    render({ defaultValue: "2027-01-20", required: true });
    open();
    expect(named("Очистить")).toBeUndefined();
    mounted!.unmount();
    const onChange = render({ defaultValue: "2027-01-20" });
    open();
    act(() => named("Очистить")!.click());
    expect(onChange.mock.calls).toEqual([[""]]);
    expect(button().textContent).toBe("Выберите дату");
    expect(document.activeElement).toBe(button());
    expect(sent()).toBe("");
  });
});

describe("DateField: быстрые сроки", () => {
  const quick = [
    { label: "Через месяц", value: "2027-02-14" },
    { label: "Не горит", value: "" },
  ];
  const chip = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("form button")].find((el) => el.textContent === name)!;

  it("кнопка пишет дату событием input — один onChange; та же дата — ни одного; совпавшая помечена", () => {
    const onChange = vi.fn();
    function Screen() {
      const [value, setValue] = useState("");
      return (
        <form>
          <DateField
            label="Дата"
            name="when"
            quick={quick}
            value={value}
            onChange={(next) => {
              onChange(next);
              setValue(next);
            }}
          />
        </form>
      );
    }
    mounted = mount(<Screen />);
    const inputs = vi.fn();
    window.addEventListener("input", inputs);
    act(() => chip("Через месяц").click());
    expect(inputs).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls).toEqual([["2027-02-14"]]);
    expect(button().textContent).toBe("14 февраля 2027");
    expect(sent()).toBe("2027-02-14");
    expect(chip("Через месяц").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Не горит").getAttribute("aria-pressed")).toBe("false");
    // Кольцо — тень, в режиме высокой контрастности его нет.
    expect(chip("Через месяц").className).toContain("forced-colors:aria-pressed:underline");

    act(() => chip("Через месяц").click());
    expect(inputs).toHaveBeenCalledTimes(1);
    act(() => chip("Не горит").click());
    window.removeEventListener("input", inputs);
    expect(onChange.mock.calls).toEqual([["2027-02-14"], [""]]);
    expect(button().textContent).toBe("Выберите дату");
  });

  it("кнопки стоят под ошибкой поля и отключаются вместе с ним", () => {
    render({ quick, error: "Укажите дату", disabled: true });
    const error = document.querySelector('[role="alert"]')!;
    expect(error.compareDocumentPosition(chip("Через месяц")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chip("Через месяц").disabled).toBe(true);
  });
});

describe("DateField на телефоне", () => {
  it("открывается шторка с подписью поля; выбор закрывает её", () => {
    document.documentElement.dataset.device = "mobile";
    const onChange = render();
    act(() => button().click());
    const sheet = document.querySelector("[data-vaul-drawer]")!;
    expect(sheet.querySelector("h2")?.textContent).toBe("Желаемая дата");
    expect(sheet.contains(grid())).toBe(true);
    expect(focused()).toBe("15 января 2027, пятница");
    act(() => day("18 января").click());
    expect(onChange.mock.calls).toEqual([["2027-01-18"]]);
    expect(expanded()).toBe("false");
  });
});

describe("DateField: разметка для диктора", () => {
  it("смена месяца объявляется, столбцы названы полностью", () => {
    render();
    open();
    expect(month().getAttribute("aria-live")).toBe("polite");
    act(() => named("Следующий месяц")!.click());
    expect(month().textContent).toBe("Февраль 2027");
    expect(grid()!.querySelector('[role="columnheader"]')?.getAttribute("aria-label")).toBe("понедельник");
  });

  it.each(["desktop", "mobile"])("axe не находит нарушений у открытого календаря (%s)", async (device) => {
    vi.useRealTimers();
    document.documentElement.dataset.device = device;
    render({ defaultValue: "2027-02-10", min: "2027-02-05", error: "Ошибка" });
    open();
    const { violations } = await axe.run(document.body, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"], rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`)).toEqual([]);
  });
});
