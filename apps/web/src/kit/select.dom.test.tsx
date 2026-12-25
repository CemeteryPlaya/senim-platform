// @vitest-environment jsdom
import axe from "axe-core";
import { act, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Select, type SelectProps } from "./Select";
import { html, hydrate, mount, press, type Mounted } from "./test-utils";

const CITIES = [
  { value: "ala", label: "Алматы" },
  { value: "ast", label: "Астана" },
  { value: "krg", label: "Караганда" },
  { value: "kok", label: "Кокшетау", disabled: true },
  { value: "kst", label: "Костанай" },
  { value: "yol", label: "Ёлка" },
];

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  delete document.documentElement.dataset.device;
  vi.useRealTimers();
});

const button = () => document.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
const native = () => document.querySelector<HTMLSelectElement>('select[name="city"]')!;
const list = () => document.querySelector<HTMLElement>('[role="listbox"]');
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const row = (label: string) => rows().find((el) => el.textContent === label)!;
const focused = () => document.activeElement?.textContent;
const expanded = () => button().getAttribute("aria-expanded");
const sent = () => new FormData(document.querySelector("form")!).get("city");

function render(props: Partial<SelectProps> = {}) {
  const onChange = vi.fn();
  mounted = mount(
    <form>
      <Select label="Город" name="city" placeholder="Выберите город" options={CITIES} onChange={onChange} {...props} />
    </form>,
  );
  return onChange;
}
/** Открыть с клавиатуры: фокус — на кнопке, как у человека, который пришёл по Tab. */
function open(key = "ArrowDown") {
  act(() => button().focus());
  return press(button(), key);
}
const type = (text: string) => {
  for (const letter of text) press(document.activeElement!, letter);
};

describe("Select: открытие", () => {
  it.each(["Enter", " ", "ArrowDown", "ArrowUp"])("клавиша «%s» открывает список и не прокручивает страницу; фокус — на выбранной строке", (key) => {
    render({ defaultValue: "krg" });
    const event = open(key);
    expect(event.defaultPrevented).toBe(true);
    expect(expanded()).toBe("true");
    expect(focused()).toBe("Караганда");
    expect(document.activeElement?.getAttribute("role")).toBe("option");
    expect(button().getAttribute("aria-controls")).toBe(list()!.id);
  });

  it("нажатие открывает, второе — закрывает; ничего не выбрано — фокус на первой строке", () => {
    render();
    act(() => button().click());
    expect(expanded()).toBe("true");
    expect(focused()).toBe("Алматы");
    act(() => button().click());
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button());
  });

  it("окно видно слою подсказок, список назван именем поля, выбранная строка помечена", () => {
    render({ defaultValue: "krg" });
    open();
    expect(list()!.closest('[role="dialog"]')?.getAttribute("data-state")).toBe("open");
    expect(list()!.getAttribute("aria-label")).toBe("Город");
    expect(rows().filter((el) => el.getAttribute("aria-selected") === "true").map((el) => el.textContent)).toEqual(["Караганда"]);
    expect(row("Караганда").querySelector("svg")).not.toBeNull();
    expect(row("Алматы").querySelector("svg")).toBeNull();
  });
});

describe("Select: выбранная строка на виду", () => {
  it("список открывается прокрученным к ней — и когда высоту окна посчитали уже после открытия", async () => {
    // Раскладки в jsdom нет: строки по 40 px, список сначала во весь рост, потом окну оставили 80 px.
    let listHeight = 240;
    const isList = (el: Element) => el.getAttribute("role") === "listbox";
    const sizes = [
      vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
        return isList(this) ? listHeight : 40;
      }),
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
        return isList(this) ? 240 : 40;
      }),
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        return new DOMRect(0, rows().includes(this as HTMLElement) ? rows().indexOf(this as HTMLElement) * 40 : 0, 0, 0);
      }),
    ];
    const style = document.createElement("style");
    style.textContent = "[role=listbox] { overflow-y: auto }";
    document.head.append(style);
    try {
      render({ defaultValue: "kst" });
      open();
      listHeight = 80;
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(focused()).toBe("Костанай");
      // Пятая строка — посередине: 160 − (80 − 40) / 2.
      expect(list()!.scrollTop).toBe(140);
    } finally {
      style.remove();
      for (const spy of sizes) spy.mockRestore();
    }
  });
});

describe("Select: пустой выбор", () => {
  it("placeholder — вид подсказки в поле, строки в списке нет", () => {
    render();
    expect(button().textContent).toBe("Выберите город");
    open();
    expect(rows().map((el) => el.textContent)).toEqual(CITIES.map((c) => c.label));
  });

  it("emptyLabel — настоящая строка: выбирается и даёт пустое значение", () => {
    const onChange = render({ placeholder: undefined, emptyLabel: "Любой", defaultValue: "ast" });
    open();
    expect(rows()[0].textContent).toBe("Любой");
    act(() => row("Любой").click());
    expect(onChange.mock.calls).toEqual([[""]]);
    expect(button().textContent).toBe("Любой");
    expect(sent()).toBe("");
  });

  it("пустой вариант нативного списка не отключён: иначе браузер не положит поле в форму", () => {
    const empty = /<option value=""[^>]*>/;
    for (const props of [{ placeholder: "Выберите город" }, { emptyLabel: "Любой" }]) {
      const out = html(<Select label="Город" name="city" options={CITIES} {...props} />);
      expect(out.match(empty)?.[0]).not.toContain("disabled");
    }
    expect(html(<Select label="Город" name="city" options={CITIES} />)).not.toMatch(empty);
  });

  it("без пустого варианта выбран первый, как у нативного списка, и onChange об этом не сообщает", () => {
    const onChange = render({ placeholder: undefined });
    expect(button().textContent).toBe("Алматы");
    expect(sent()).toBe("ala");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("значения больше нет среди вариантов (тип мебели выключили) — onChange(\"\"), а не первый попавшийся вариант", () => {
    const onChange = vi.fn();
    function Screen() {
      const [value, setValue] = useState("gone");
      return (
        <form>
          <Select
            label="Город"
            name="city"
            placeholder="Выберите город"
            options={CITIES}
            value={value}
            onChange={(next) => {
              onChange(next);
              setValue(next);
            }}
          />
        </form>
      );
    }
    mounted = hydrate(<Screen />);
    expect(onChange.mock.calls).toEqual([[""]]);
    expect(button().textContent).toBe("Выберите город");
    expect(sent()).toBe("");
  });
});

describe("Select: движение и выбор", () => {
  it("↓ ↑ Home End: отключённая строка пропускается, край — упор", () => {
    render({ defaultValue: "krg" });
    open();
    press(document.activeElement!, "ArrowDown");
    expect(focused()).toBe("Костанай");
    press(document.activeElement!, "ArrowUp");
    expect(focused()).toBe("Караганда");
    press(document.activeElement!, "End");
    expect(focused()).toBe("Ёлка");
    press(document.activeElement!, "ArrowDown");
    expect(focused()).toBe("Ёлка");
    press(document.activeElement!, "Home");
    expect(focused()).toBe("Алматы");
    press(document.activeElement!, "ArrowUp");
    expect(focused()).toBe("Алматы");
    // В списке одна остановка Tab — строка в фокусе.
    expect(rows().filter((el) => el.tabIndex === 0).map((el) => el.textContent)).toEqual(["Алматы"]);
  });

  it.each(["Enter", " "])("«%s» выбирает строку, закрывает окно и возвращает фокус на кнопку", (key) => {
    const onChange = render();
    open();
    press(document.activeElement!, "ArrowDown");
    press(document.activeElement!, key);
    expect(onChange.mock.calls).toEqual([["ast"]]);
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button());
    expect(button().textContent).toBe("Астана");
    expect(sent()).toBe("ast");
  });

  it.each([
    ["desktop", "Enter"],
    ["desktop", " "],
    ["mobile", "Enter"],
    ["mobile", " "],
  ])("удержанная клавиша только открывает окно и ничего не выбирает (%s, «%s»)", (device, key) => {
    document.documentElement.dataset.device = device;
    const onChange = render();
    open(key);
    expect(press(document.activeElement!, key, { repeat: true }).defaultPrevented).toBe(true);
    expect(expanded()).toBe("true");
    expect(onChange).not.toHaveBeenCalled();
    // Нажатая заново — выбирает, а её автоповтор на кнопке окно снова не открывает.
    press(document.activeElement!, key);
    expect(onChange.mock.calls).toEqual([["ala"]]);
    press(button(), key, { repeat: true });
    expect(expanded()).toBe("false");
  });

  it("нажатие на строку — то же; на отключённую — ничего", () => {
    const onChange = render();
    open();
    act(() => row("Кокшетау").click());
    expect(expanded()).toBe("true");
    expect(onChange).not.toHaveBeenCalled();
    act(() => row("Костанай").click());
    expect(onChange.mock.calls).toEqual([["kst"]]);
    expect(document.activeElement).toBe(button());
  });

  it("та же строка — окно закрывается без onChange", () => {
    const onChange = render({ defaultValue: "ast" });
    open();
    press(document.activeElement!, "Enter");
    expect(expanded()).toBe("false");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Esc ничего не меняет и возвращает фокус", () => {
    const onChange = render({ defaultValue: "ast" });
    open();
    press(document.activeElement!, "ArrowDown");
    press(document.activeElement!, "Escape");
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button());
    expect(onChange).not.toHaveBeenCalled();
    expect(sent()).toBe("ast");
  });

  it("набор букв: «ка» → Караганда, повтор буквы — следующая, через 700 мс набор начинается заново, «ё» = «е»", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    render();
    open();
    type("ка");
    expect(focused()).toBe("Караганда");
    vi.advanceTimersByTime(701);
    type("к");
    // Кокшетау отключён — следующая на «к» — Костанай, дальше снова Караганда.
    expect(focused()).toBe("Костанай");
    type("к");
    expect(focused()).toBe("Караганда");
    vi.advanceTimersByTime(701);
    type("ел");
    expect(focused()).toBe("Ёлка");
    vi.advanceTimersByTime(701);
    type("ю");
    expect(focused()).toBe("Ёлка");
  });

  it("пробел посреди набора — часть названия, а не выбор", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const onChange = render({
      options: [
        { value: "1", label: "Не важно" },
        { value: "2", label: "Не знаю" },
      ],
    });
    open();
    type("не з");
    expect(focused()).toBe("Не знаю");
    expect(onChange).not.toHaveBeenCalled();
    expect(expanded()).toBe("true");
  });
});

describe("Select: уход из списка", () => {
  it("Tab закрывает окно, ставит фокус на кнопку и дальше действует браузер", () => {
    render();
    open();
    const event = press(document.activeElement!, "Tab");
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button());
    // Переход на следующее поле — действие браузера по умолчанию; невидимый нативный элемент на пути не стоит.
    expect(event.defaultPrevented).toBe(false);
    expect(native().tabIndex).toBe(-1);
  });

  it("окно догасло уже после ухода — фокус у следующего поля оно не отнимает", async () => {
    mounted = mount(
      <form>
        <Select label="Город" name="city" placeholder="Выберите город" options={CITIES} />
        <input aria-label="Дальше" />
      </form>,
    );
    open();
    press(document.activeElement!, "Tab");
    // Переход по Tab за браузер: в jsdom его нет.
    const next = document.querySelector<HTMLInputElement>('input[aria-label="Дальше"]')!;
    act(() => next.focus());
    // Esc в другом поле, пока окно гаснет, — не про это окно.
    press(next, "Escape");
    expect(document.activeElement).toBe(next);
    for (let i = 0; list() && i < 60; i += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(list()).toBeNull();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(document.activeElement).toBe(next);
  });

  it("нажатие вне окна закрывает его и фокус не отнимает", async () => {
    render();
    open();
    // Radix подписывается на нажатия вне окна в следующем такте.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    act(() => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(expanded()).toBe("false");
    expect(document.activeElement).not.toBe(button());
  });
});

describe("Select: открыт снова раньше, чем догас", () => {
  it("фокус в списке на выбранной строке, стрелки ходят, Esc закрывает", async () => {
    render({ defaultValue: "ala" });
    open();
    press(document.activeElement!, "End");
    press(document.activeElement!, "Enter");
    expect(list()).not.toBeNull();
    press(button(), "Enter");
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(expanded()).toBe("true");
    expect(document.activeElement?.getAttribute("role")).toBe("option");
    expect(focused()).toBe("Ёлка");
    press(document.activeElement!, "Home");
    expect(focused()).toBe("Алматы");
    press(document.activeElement!, "Escape");
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button());
  });
});

describe("Select на телефоне", () => {
  it("открывается шторка с подписью поля; выбор закрывает её; кнопка — та же самая", () => {
    document.documentElement.dataset.device = "mobile";
    const onChange = render({ defaultValue: "ast" });
    const before = button();
    act(() => button().click());
    const sheet = document.querySelector("[data-vaul-drawer]")!;
    expect(sheet.querySelector("h2")?.textContent).toBe("Город");
    expect(sheet.contains(list())).toBe(true);
    expect(document.querySelector("[data-radix-popper-content-wrapper]")).toBeNull();
    expect(button()).toBe(before);
    expect(expanded()).toBe("true");
    expect(button().getAttribute("aria-controls")).toBe(list()!.id);
    expect(focused()).toBe("Астана");

    act(() => row("Костанай").click());
    expect(onChange.mock.calls).toEqual([["kst"]]);
    expect(expanded()).toBe("false");
    expect(button().textContent).toBe("Костанай");
  });

  it("Tab остаётся в шторке: окно не закрывается", () => {
    document.documentElement.dataset.device = "mobile";
    render();
    act(() => button().click());
    press(document.activeElement!, "Tab");
    expect(expanded()).toBe("true");
  });
});

describe("Select: разметка для диктора", () => {
  it.each(["desktop", "mobile"])("axe не находит нарушений у открытого списка (%s)", async (device) => {
    document.documentElement.dataset.device = device;
    render({ defaultValue: "ast", error: "Ошибка", required: true });
    open();
    // Контраст считает только настоящий браузер.
    const { violations } = await axe.run(document.body, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"], rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`)).toEqual([]);
  });
});
