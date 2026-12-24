// @vitest-environment jsdom
import { act, cloneElement, useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateField } from "./DateField";
import { writeNative } from "./picker";
import { Select } from "./Select";
import { html, hydrate, mount, type Mounted } from "./test-utils";

/** Свойства, общие для обоих полей: правила связи с нативным элементом у них одни. */
type Common = { value?: string; defaultValue?: string; onChange?: (value: string) => void; error?: string; disabled?: boolean; required?: boolean; id?: string; "aria-describedby"?: string };

type Kind = { title: string; native: "select" | "input"; field: (props: Common) => ReactElement; one: string; oneText: string; two: string; twoText: string; emptyText: string };

const KINDS: Kind[] = [
  {
    title: "Select",
    native: "select",
    field: (props) => (
      <Select
        label="Поле"
        name="field"
        placeholder="Выберите тип"
        options={[
          { value: "a", label: "Кухня" },
          { value: "b", label: "Шкаф" },
        ]}
        {...props}
      />
    ),
    one: "a",
    oneText: "Кухня",
    two: "b",
    twoText: "Шкаф",
    emptyText: "Выберите тип",
  },
  {
    title: "DateField",
    native: "input",
    field: (props) => <DateField label="Поле" name="field" {...props} />,
    one: "2027-01-15",
    oneText: "15 января 2027",
    two: "2027-02-20",
    twoText: "20 февраля 2027",
    emptyText: "Выберите дату",
  },
];

let mounted: Mounted | null = null;
const consoleError = vi.spyOn(console, "error");
beforeEach(() => {
  consoleError.mockClear();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  // Предупреждение React (расхождение разметки, смена управляемости) — ошибка поля.
  expect(consoleError).not.toHaveBeenCalled();
});

const button = () => document.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
const native = () => document.querySelector<HTMLSelectElement | HTMLInputElement>('select[name="field"], input[name="field"]')!;
const sent = () => new FormData(document.querySelector("form")!).get("field");
const nextTick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** Экран держит значение у себя, как шаги заявки. */
function Controlled({ kind, start, onChange }: { kind: Kind; start: string; onChange: (value: string) => void }) {
  const [value, setValue] = useState(start);
  return (
    <form>
      {kind.field({
        value,
        onChange: (next) => {
          onChange(next);
          setValue(next);
        },
      })}
      <button type="button" data-testid="screen" onClick={() => setValue(kind.two)} />
    </form>
  );
}

describe.each(KINDS)("$title: до и после гидратации", (kind) => {
  it("с сервера — обычный нативный элемент с id подписи; кнопки ещё нет", () => {
    const out = html(kind.field({ defaultValue: kind.one, error: "Ошибка", "aria-describedby": "hint" }));
    const id = /<label[^>]* for="([^"]+)"/.exec(out)?.[1];
    expect(out).toMatch(new RegExp(`<${kind.native}[^>]* id="${id}"`));
    expect(out).toContain('name="field"');
    expect(out).toContain('aria-invalid="true"');
    expect(out).toMatch(/aria-describedby="hint [^"]+"/);
    expect(out).not.toContain('role="combobox"');
    expect(out).not.toContain("aria-hidden=\"true\" tabindex");
  });

  it("после гидратации id, описание и ошибка — у кнопки, нативный элемент невидим и не ловит Tab", () => {
    mounted = hydrate(<form>{kind.field({ defaultValue: kind.one, id: "f", error: "Ошибка", required: true, "aria-describedby": "hint" })}</form>);
    expect(button().id).toBe("f");
    expect(mounted.container.querySelector("label")?.htmlFor).toBe("f");
    expect(button().textContent).toBe(kind.oneText);
    expect(button().getAttribute("aria-haspopup")).toBe("dialog");
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(button().hasAttribute("aria-controls")).toBe(false);
    expect(button().getAttribute("aria-required")).toBe("true");
    expect(button().getAttribute("aria-invalid")).toBe("true");
    expect(button().getAttribute("aria-describedby")).toBe("hint f-error");
    expect(button().dataset.field).toBe("field");

    expect(native().id).toBe("");
    expect(native().tabIndex).toBe(-1);
    expect(native().getAttribute("aria-hidden")).toBe("true");
    // Первое поле с ошибкой форма ищет по порядку элементов: кнопка должна найтись раньше.
    const elements = [...document.querySelector("form")!.elements];
    expect(elements.indexOf(button())).toBeLessThan(elements.indexOf(native()));
    // Невидимое поле браузер проверять не должен: подсказка «заполните поле» встала бы на пустом месте.
    expect(native().required).toBe(false);
  });

  it("фокус, стоявший на нативном элементе, переходит на кнопку", () => {
    mounted = hydrate(<form>{kind.field({})}</form>, () => native().focus());
    expect(document.activeElement).toBe(button());
  });

  it("чужой фокус не трогает", () => {
    mounted = hydrate(
      <form>
        <input aria-label="Другое" />
        {kind.field({})}
      </form>,
      (container) => container.querySelector<HTMLInputElement>('input[aria-label="Другое"]')!.focus(),
    );
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Другое");
  });

  it("нажатие на подпись ставит фокус на кнопку и окна не открывает", () => {
    mounted = hydrate(<form>{kind.field({})}</form>);
    act(() => mounted!.container.querySelector("label")!.click());
    expect(document.activeElement).toBe(button());
    expect(button().getAttribute("aria-expanded")).toBe("false");
  });

  it("длинное значение переносится, а не обрезается: поле растёт, в одну строку — прежней высоты", () => {
    mounted = hydrate(<form>{kind.field({ defaultValue: kind.one })}</form>);
    const classes = `${button().className} ${button().firstElementChild!.className}`.split(" ");
    expect(classes).toContain("min-h-control");
    expect(classes).toContain("break-words");
    expect(classes).not.toContain("h-control");
    expect(classes).not.toContain("truncate");
  });

  it("отключённое поле: кнопка отключена, в форму ничего не уходит", () => {
    mounted = hydrate(<form>{kind.field({ defaultValue: kind.one, disabled: true })}</form>);
    expect(button().disabled).toBe(true);
    expect(sent()).toBeNull();
  });
});

describe.each(KINDS)("$title: выбор, сделанный до гидратации", (kind) => {
  const choose = () => {
    native().value = kind.two;
  };

  it("управляемое поле: один onChange, подпись и форма — выбранное", () => {
    const onChange = vi.fn();
    mounted = hydrate(<Controlled kind={kind} start="" onChange={onChange} />, choose);
    expect(onChange.mock.calls).toEqual([[kind.two]]);
    expect(button().textContent).toBe(kind.twoText);
    expect(sent()).toBe(kind.two);
  });

  it("неуправляемое — то же, и следующая смена начального значения выбор не стирает", () => {
    const onChange = vi.fn();
    const page = (defaultValue: string) => <form>{kind.field({ defaultValue, onChange })}</form>;
    mounted = hydrate(page(kind.one), choose);
    expect(onChange.mock.calls).toEqual([[kind.two]]);
    expect(button().textContent).toBe(kind.twoText);
    expect(sent()).toBe(kind.two);
    act(() => mounted!.root.render(page("")));
    expect(button().textContent).toBe(kind.twoText);
    expect(sent()).toBe(kind.two);
  });

  it("ничего не выбрано — onChange молчит", () => {
    const onChange = vi.fn();
    mounted = hydrate(<Controlled kind={kind} start={kind.one} onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
    expect(sent()).toBe(kind.one);
  });
});

describe("DateField: до гидратации набрана не дата", () => {
  it("набран год «27» — поле показывает то, что уйдёт в форму, и даёт очистить", () => {
    const onChange = vi.fn();
    mounted = hydrate(<Controlled kind={KINDS[1]} start="" onChange={onChange} />, () => {
      native().value = "0027-01-15";
    });
    expect(onChange.mock.calls).toEqual([["0027-01-15"]]);
    expect(sent()).toBe("0027-01-15");
    expect(button().textContent).toBe("0027-01-15");
    act(() => button().click());
    const clear = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((el) => el.textContent === "Очистить");
    act(() => clear!.click());
    expect(sent()).toBe("");
    expect(button().textContent).toBe("Выберите дату");
  });
});

describe("экран открыт переходом: выбора до гидратации не было — onChange молчит", () => {
  const options = [{ value: "a", label: "Кухня" }];
  it.each([
    ["значения нет среди вариантов", <Select key="1" label="Поле" name="field" placeholder="Выберите тип" options={options} value="старое" />],
    ["варианты придут позже", <Select key="2" label="Поле" name="field" placeholder="Выберите тип" options={[]} value="a" />],
    ["пустого варианта нет", <Select key="3" label="Поле" name="field" options={options} value="" />],
  ])("%s", (_, field) => {
    const onChange = vi.fn();
    mounted = mount(cloneElement(field, { onChange }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe.each(KINDS)("$title: запись значения", (kind) => {
  const events = () => {
    const seen: string[] = [];
    const listener = (event: Event) => seen.push(`${event.type}:${(event.target as HTMLInputElement).name}`);
    window.addEventListener("input", listener);
    window.addEventListener("change", listener);
    return {
      seen,
      stop: () => {
        window.removeEventListener("input", listener);
        window.removeEventListener("change", listener);
      },
    };
  };

  it.each(["управляемое", "неуправляемое"])("%s: по одному input и change до окна, один onChange, значение — в форме", (mode) => {
    const onChange = vi.fn();
    mounted = mount(mode === "управляемое" ? <Controlled kind={kind} start={kind.one} onChange={onChange} /> : <form>{kind.field({ defaultValue: kind.one, onChange })}</form>);
    const log = events();
    act(() => writeNative(native(), kind.two));
    log.stop();
    expect(log.seen).toEqual(["input:field", "change:field"]);
    expect(onChange.mock.calls).toEqual([[kind.two]]);
    expect(button().textContent).toBe(kind.twoText);
    expect(sent()).toBe(kind.two);
  });

  it("то же значение — ни одного события", () => {
    const onChange = vi.fn();
    mounted = mount(<Controlled kind={kind} start={kind.one} onChange={onChange} />);
    const log = events();
    act(() => writeNative(native(), kind.one));
    log.stop();
    expect(log.seen).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("значение поставил браузер (автозаполнение): перерисовка между обработчиками события его не стирает", () => {
    const onChange = vi.fn();
    mounted = mount(<Controlled kind={kind} start={kind.one} onChange={onChange} />);
    // Между обработчиками события пользователя браузер выполняет микрозадачи — и React успевает перерисовать поле раньше
    // своего обработчика. В jsdom событие идёт из кода, поэтому перерисовку вызываем сами.
    for (const type of ["input", "change"]) document.querySelector("form")!.addEventListener(type, () => flushSync(() => {}));
    act(() => writeNative(native(), kind.two));
    expect(onChange.mock.calls).toEqual([[kind.two]]);
    expect(sent()).toBe(kind.two);
  });

  it("значение сменил экран (черновик, быстрый срок) — подпись и форма следуют за ним", () => {
    const onChange = vi.fn();
    mounted = mount(<Controlled kind={kind} start={kind.one} onChange={onChange} />);
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="screen"]')!.click());
    expect(button().textContent).toBe(kind.twoText);
    expect(sent()).toBe(kind.two);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe.each(KINDS)("$title: начальное значение и сброс формы", (kind) => {
  it.each([
    ["с сервера", hydrate],
    ["после перехода", mount],
  ])("страница %s: смена defaultValue («Сбросить» в журнале) меняет подпись и форму, пока поле не трогали", (_, render) => {
    const onChange = vi.fn();
    const page = (defaultValue: string) => <form>{kind.field({ defaultValue, onChange })}</form>;
    mounted = render(page(kind.one));
    act(() => mounted!.root.render(page("")));
    expect(button().textContent).toBe(kind.emptyText);
    expect(sent()).toBe("");
    act(() => mounted!.root.render(page(kind.two)));
    expect(button().textContent).toBe(kind.twoText);
    expect(sent()).toBe(kind.two);
    expect(onChange).not.toHaveBeenCalled();
    // Выбранное человеком новое начальное значение уже не перебивает.
    act(() => writeNative(native(), kind.one));
    act(() => mounted!.root.render(page("")));
    expect(sent()).toBe(kind.one);
  });

  it("form.reset() возвращает подпись, а повторный выбор той же строки снова даёт onChange", async () => {
    const onChange = vi.fn();
    mounted = hydrate(<form>{kind.field({ defaultValue: kind.one, onChange })}</form>);
    act(() => writeNative(native(), kind.two));
    act(() => document.querySelector("form")!.reset());
    await nextTick();
    expect(button().textContent).toBe(kind.oneText);
    expect(sent()).toBe(kind.one);
    act(() => writeNative(native(), kind.two));
    expect(onChange.mock.calls).toEqual([[kind.two], [kind.two]]);
    expect(button().textContent).toBe(kind.twoText);
  });

  it("сброс возвращает к нынешнему начальному значению, а не к первому", async () => {
    const page = (defaultValue: string) => <form>{kind.field({ defaultValue })}</form>;
    mounted = hydrate(page(kind.one));
    act(() => mounted!.root.render(page(kind.two)));
    act(() => document.querySelector("form")!.reset());
    await nextTick();
    expect(button().textContent).toBe(kind.twoText);
    expect(sent()).toBe(kind.two);
  });

  it("управляемое поле сброс не расходит с состоянием экрана", async () => {
    const onChange = vi.fn();
    mounted = mount(<Controlled kind={kind} start="" onChange={onChange} />);
    act(() => writeNative(native(), kind.two));
    act(() => document.querySelector("form")!.reset());
    await nextTick();
    expect(button().textContent).toBe(kind.twoText);
    expect(sent()).toBe(kind.two);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("отменённый сброс поле не трогает", async () => {
    mounted = mount(
      <form onReset={(event) => event.preventDefault()}>{kind.field({ defaultValue: kind.one })}</form>,
    );
    act(() => writeNative(native(), kind.two));
    act(() => document.querySelector("form")!.reset());
    await nextTick();
    expect(sent()).toBe(kind.two);
  });

  it("React сам сбрасывает форму после действия — подпись следует", async () => {
    const received: unknown[] = [];
    mounted = mount(<form action={(data) => void received.push(data.get("field"))}>{kind.field({ defaultValue: kind.one })}</form>);
    act(() => writeNative(native(), kind.two));
    await act(async () => document.querySelector("form")!.requestSubmit());
    await nextTick();
    expect(received).toEqual([kind.two]);
    expect(button().textContent).toBe(kind.oneText);
    expect(sent()).toBe(kind.one);
  });
});
