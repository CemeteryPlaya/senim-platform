// @vitest-environment jsdom
import { act, useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Напрямую из файлов, а не из ./index: тест окон не зависит от остального kit.
import { ConfirmDialog, Dialog } from "./Dialog";
import { PhotoGallery } from "./PhotoGallery";
import { Sheet } from "./Sheet";
import { mount, type Mounted } from "./test-utils";

/**
 * Браузер с `CloseWatcher` по правилам стандарта HTML: новый наблюдатель получает свою группу, только если после прошлого
 * был жест человека, иначе встаёт в последнюю; «Назад» закрывает последнюю группу целиком, с конца; наблюдатель
 * одноразовый — сначала уничтожен, потом событие `close`.
 */
function fakeBrowser() {
  let groups: CloseWatcher[][] = [];
  let allowedGroups = 1;
  let gestureAddsGroup = true;
  let created = 0;

  class CloseWatcher {
    onclose: (() => void) | null = null;
    constructor() {
      created += 1;
      if (groups.length < allowedGroups) groups.push([this]);
      else groups[groups.length - 1].push(this);
      gestureAddsGroup = true;
    }
    destroy() {
      groups = groups.map((group) => group.filter((watcher) => watcher !== this)).filter((group) => group.length > 0);
    }
  }

  return {
    CloseWatcher,
    /** Сколько наблюдателей создано за тест. */
    created: () => created,
    /** Сколько наблюдателей сейчас ждут «Назад». */
    active: () => groups.flat().length,
    /** Нажатие человека: следующее окно закрывается отдельно от уже открытых. */
    press(element: HTMLElement) {
      if (gestureAddsGroup) allowedGroups += 1;
      gestureAddsGroup = false;
      act(() => element.click());
    },
    /** Системная «Назад». */
    back() {
      act(() => {
        for (const watcher of [...(groups.at(-1) ?? [])].reverse()) {
          watcher.destroy();
          watcher.onclose?.();
        }
      });
      if (allowedGroups > 1) allowedGroups -= 1;
    },
    /** Esc: сначала `keydown` странице, наблюдателям — только если она его не отменила. */
    escape() {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => void (document.activeElement ?? document.body).dispatchEvent(event));
      if (!event.defaultPrevented) this.back();
    },
  };
}

let browser: ReturnType<typeof fakeBrowser>;
let mounted: Mounted | null = null;

const show = (element: ReactElement) => {
  mounted = mount(element);
};
const rerender = (element: ReactElement) => act(() => mounted?.root.render(element));

/** Заголовки открытых окон, снизу вверх. */
const openWindows = (): (string | undefined)[] =>
  [...document.querySelectorAll('[role="dialog"][data-state="open"]')].map(
    (el) => document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent ?? undefined,
  );

const button = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent === name);
  if (!found) throw new Error(`нет кнопки «${name}»`);
  return found;
};

beforeEach(() => {
  browser = fakeBrowser();
  vi.stubGlobal("CloseWatcher", browser.CloseWatcher);
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe.each([
  ["Sheet", Sheet],
  ["Dialog", Dialog],
] as const)("%s и системная «Назад» Android", (_name, Window) => {
  /** Окно, которое держит экран; обработчик новый на каждой отрисовке, как на экранах приложения. */
  function Held({ onChange }: { onChange: (open: boolean) => void }) {
    const [open, setOpen] = useState(true);
    return (
      <Window
        title="Окно"
        open={open}
        onOpenChange={(next) => {
          onChange(next);
          setOpen(next);
        }}
      />
    );
  }

  it("закрывает окно один раз; история браузера не меняется", () => {
    const change = vi.fn();
    const entries = window.history.length;
    show(<Held onChange={change} />);
    expect(openWindows()).toEqual(["Окно"]);
    expect(browser.active()).toBe(1);

    browser.back();
    expect(change.mock.calls).toEqual([[false]]);
    expect(openWindows()).toEqual([]);
    expect(browser.active()).toBe(0);
    expect(window.history.length).toBe(entries);
  });

  it("окно, которое открыла своя кнопка, — так же; закрытое окно «Назад» не перехватывает", () => {
    show(<Window title="Окно" trigger={<button type="button">Открыть</button>} />);
    expect(browser.active()).toBe(0);
    browser.press(button("Открыть"));
    expect(openWindows()).toEqual(["Окно"]);
    expect(browser.active()).toBe(1);
    browser.back();
    expect(openWindows()).toEqual([]);
    expect(browser.active()).toBe(0);
  });

  it("закрыли иначе или ушли со страницы — наблюдателя не остаётся", () => {
    show(<Window title="Окно" open onOpenChange={() => {}} />);
    expect(browser.active()).toBe(1);
    rerender(<Window title="Окно" open={false} onOpenChange={() => {}} />);
    expect(browser.active()).toBe(0);

    rerender(<Window title="Окно" open onOpenChange={() => {}} />);
    expect(browser.active()).toBe(1);
    mounted?.unmount();
    mounted = null;
    expect(browser.active()).toBe(0);
  });

  it("Esc закрывает один раз: его гасит само окно, до наблюдателя он не доходит", () => {
    const change = vi.fn();
    show(<Held onChange={change} />);
    browser.escape();
    expect(change.mock.calls).toEqual([[false]]);
  });

  it("перерисовка открытого окна наблюдателя не пересоздаёт, а «Назад» зовёт свежий обработчик", () => {
    const stale = vi.fn();
    const fresh = vi.fn();
    show(<Window title="Окно" open onOpenChange={stale} />);
    rerender(<Window title="Окно" open onOpenChange={fresh} />);
    expect(browser.created()).toBe(1);
    browser.back();
    expect(stale).not.toHaveBeenCalled();
    expect(fresh.mock.calls).toEqual([[false]]);
  });

  it("dismissible={false} — наблюдателя нет; снова можно закрыть — есть", () => {
    const change = vi.fn();
    show(<Window title="Окно" open onOpenChange={change} dismissible={false} />);
    expect(browser.created()).toBe(0);
    browser.back();
    browser.escape();
    expect(change).not.toHaveBeenCalled();

    rerender(<Window title="Окно" open onOpenChange={change} />);
    expect(browser.active()).toBe(1);
    rerender(<Window title="Окно" open onOpenChange={change} dismissible={false} />);
    expect(browser.active()).toBe(0);
  });

  it("браузер отказал в наблюдателе — окно открывается и закрывается как обычно", () => {
    vi.stubGlobal(
      "CloseWatcher",
      class {
        constructor() {
          throw new DOMException("Not allowed", "InvalidStateError");
        }
      },
    );
    const change = vi.fn();
    show(<Held onChange={change} />);
    expect(openWindows()).toEqual(["Окно"]);
    browser.escape();
    expect(change.mock.calls).toEqual([[false]]);
  });

  it("CloseWatcher в браузере нет — окно работает как раньше", () => {
    vi.unstubAllGlobals();
    expect("CloseWatcher" in window).toBe(false);
    const change = vi.fn();
    show(<Held onChange={change} />);
    expect(openWindows()).toEqual(["Окно"]);
    browser.escape();
    expect(change.mock.calls).toEqual([[false]]);
  });
});

describe("PhotoGallery и системная «Назад»", () => {
  it("закрывает снимок, а не страницу; закрыт — наблюдателя нет", () => {
    show(<PhotoGallery photos={[{ src: "/a.webp", alt: "Кухня" }, { src: "/b.webp", alt: "Остров" }]} layout="mosaic" label="Фото работы" sizes="100vw" />);
    expect(browser.active()).toBe(0);
    const tile = document.querySelector<HTMLButtonElement>("button");
    if (!tile) throw new Error("нет плитки");
    browser.press(tile);
    expect(openWindows()).toHaveLength(1);
    expect(browser.active()).toBe(1);

    browser.back();
    expect(openWindows()).toEqual([]);
    expect(browser.active()).toBe(0);
  });
});

describe("ConfirmDialog и системная «Назад»", () => {
  const texts = { title: "Отменить сделку?", description: "Это нельзя вернуть.", confirmLabel: "Отменить сделку" };

  it("поверх шторки: окна закрываются по одному, с верхнего", () => {
    function Nested() {
      const [sheet, setSheet] = useState(true);
      const [confirm, setConfirm] = useState(false);
      return (
        <Sheet title="Шторка" open={sheet} onOpenChange={(next) => setSheet(next)}>
          <button type="button" onClick={() => setConfirm(true)}>
            Отменить
          </button>
          <ConfirmDialog {...texts} device="mobile" onConfirm={() => {}} open={confirm} onOpenChange={(next) => setConfirm(next)} />
        </Sheet>
      );
    }
    show(<Nested />);
    browser.press(button("Отменить"));
    expect(openWindows()).toEqual(["Шторка", texts.title]);

    browser.back();
    expect(openWindows()).toEqual(["Шторка"]);
    browser.back();
    expect(openWindows()).toEqual([]);
  });

  it.each(["mobile", "desktop"] as const)("%s: пока идёт действие, «Назад» окно не закрывает; действие отказало — снова закрывает", async (device) => {
    let finish: (done: boolean) => void = () => {};
    const change = vi.fn();
    const action = () => new Promise<boolean>((resolve) => (finish = resolve));
    show(<ConfirmDialog {...texts} device={device} onConfirm={action} open onOpenChange={change} />);
    expect(browser.active()).toBe(1);

    browser.press(button(texts.confirmLabel));
    expect(browser.active()).toBe(0);
    browser.back();
    expect(change).not.toHaveBeenCalled();

    await act(async () => finish(false));
    expect(browser.active()).toBe(1);
    browser.back();
    expect(change.mock.calls).toEqual([[false]]);
  });
});
