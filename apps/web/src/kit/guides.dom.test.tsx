// @vitest-environment jsdom
import { FileText, HandCoins, MessageSquare, ShieldCheck } from "lucide-react";
import { MotionConfig } from "motion/react";
import { act, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { kit } from "@/i18n/ru/app/kit";
import { logger } from "@/platform/logger";
import { Guide, type GuideStep } from "./Guide";
import { Intro, type IntroCard } from "./Intro";
import { CHECK_IN, Milestone } from "./Milestone";
import { mount, type Mounted } from "./test-utils";

vi.mock("@/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const t = kit.guide;
const STEPS: GuideStep[] = [
  { target: "first", title: "Первая цель", body: "Здесь начинается путь." },
  { target: "second", title: "Вторая цель", body: "Здесь видно, что дальше." },
];

let mounted: Mounted | null = null;
let page: HTMLElement;
let before: HTMLButtonElement;
let other: HTMLParagraphElement;

/** Цель с `data-guide`, прямоугольником (в jsdom он нулевой) и обработчиком нажатия. */
function addTarget(key: string, box = { top: 100, left: 20, width: 200, height: 48 }) {
  const el = document.createElement("button");
  el.setAttribute("data-guide", key);
  el.textContent = key;
  el.getBoundingClientRect = () =>
    ({ ...box, x: box.left, y: box.top, right: box.left + box.width, bottom: box.top + box.height, toJSON: () => ({}) }) as DOMRect;
  const onClick = vi.fn();
  el.addEventListener("click", onClick);
  page.querySelector("section")?.append(el);
  return { el, onClick };
}

function show(element: ReactElement) {
  mounted = mount(element);
}

const card = () => document.querySelector<HTMLElement>("[data-guide-card]");
const buttonNamed = (name: string): HTMLButtonElement => {
  const found = [...(card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === name);
  if (!found) throw new Error(`нет кнопки «${name}»`);
  return found;
};
const click = (el: Element) => act(() => (el as HTMLElement).click());
const press = (key: string) => act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
const inert = (el: Element) => el.closest("[inert]") !== null;

/** Подменённый ResizeObserver: колбэки можно вызвать из теста. */
class FakeResizeObserver {
  static all: FakeResizeObserver[] = [];
  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  // В jsdom нет прокрутки к элементу; заглушка — до шпиона в тесте 1.
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  FakeResizeObserver.all = [];
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  page = document.createElement("main");
  page.innerHTML = '<button id="before">До</button><section><p id="other">Текст</p></section>';
  document.body.append(page);
  before = page.querySelector<HTMLButtonElement>("#before") as HTMLButtonElement;
  other = page.querySelector<HTMLParagraphElement>("#other") as HTMLParagraphElement;
  before.focus();
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("Guide", () => {
  it("1. показ: фокус на заголовке, «Шаг 1 из 2», «Дальше» и «Пропустить»; всё, кроме цели и карточки, inert; «окно» вокруг цели", () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    const first = addTarget("first");
    addTarget("second", { top: 300, left: 20, width: 200, height: 48 });
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={vi.fn()} />);

    const layer = card();
    if (!layer) throw new Error("карточки нет");
    expect(document.activeElement?.textContent).toBe("Первая цель");
    expect(document.activeElement?.tagName).toBe("H2");
    expect(layer.textContent).toContain(t.step(1, 2));
    expect(buttonNamed(t.next)).toBeInstanceOf(HTMLButtonElement);
    expect(buttonNamed(t.skip)).toBeInstanceOf(HTMLButtonElement);
    expect(scroll).toHaveBeenCalledWith({ block: "center" });

    // Цель и карточка доступны, всё остальное — inert (в том числе корень React и вторая цель).
    expect(inert(first.el)).toBe(false);
    expect(inert(layer)).toBe(false);
    expect(inert(before)).toBe(true);
    expect(inert(other)).toBe(true);
    expect(inert(document.querySelector('[data-guide="second"]') as Element)).toBe(true);
    // inert не ставится предку цели: он бы выключил и её.
    expect(page.hasAttribute("inert")).toBe(false);

    const hole = document.querySelector<HTMLElement>("[data-guide-hole]");
    expect(hole?.style.top).toBe("92px");
    expect(hole?.style.left).toBe("12px");
    expect(hole?.style.width).toBe("216px");
    expect(hole?.style.height).toBe("64px");
  });

  it("2. «Дальше» → шаг 2, «Понятно» → onDone(finished); inert снят со всего, фокус вернулся", () => {
    addTarget("first");
    addTarget("second", { top: 300, left: 20, width: 200, height: 48 });
    const onDone = vi.fn();
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={onAbort} />);

    click(buttonNamed(t.next));
    expect(card()?.textContent).toContain(t.step(2, 2));
    expect(document.activeElement?.textContent).toBe("Вторая цель");
    const hole = document.querySelector<HTMLElement>("[data-guide-hole]");
    expect(hole?.style.top).toBe("292px");

    click(buttonNamed(t.done));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith("finished");
    expect(onAbort).not.toHaveBeenCalled();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("3a. Esc → onDone(skipped)", () => {
    addTarget("first");
    const onDone = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={vi.fn()} />);
    press("Escape");
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith("skipped");
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    expect(document.activeElement).toBe(before);
  });

  it("3b. «Пропустить» → onDone(skipped)", () => {
    addTarget("first");
    addTarget("second", { top: 300, left: 20, width: 200, height: 48 });
    const onDone = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={vi.fn()} />);
    click(buttonNamed(t.skip));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith("skipped");
    expect(card()).toBeNull();
  });

  it("4. нажатие на затемнение ничего не делает", () => {
    addTarget("first");
    const onDone = vi.fn();
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={onAbort} />);
    const scrim = document.querySelectorAll("[data-guide-scrim]");
    expect(scrim.length).toBeGreaterThan(0);
    for (const part of scrim) click(part);
    expect(onDone).not.toHaveBeenCalled();
    expect(onAbort).not.toHaveBeenCalled();
    expect(card()).not.toBeNull();
    expect(document.activeElement?.textContent).toBe("Первая цель");
  });

  it("5. нажатие на цель → onDone(target-pressed), действие цели выполнено один раз", () => {
    const first = addTarget("first");
    addTarget("second", { top: 300, left: 20, width: 200, height: 48 });
    const onDone = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={vi.fn()} />);
    click(first.el);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith("target-pressed");
    expect(first.onClick).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
  });

  it("6a. цели первого шага нет → показан второй шаг", () => {
    addTarget("second");
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={onAbort} />);
    expect(document.activeElement?.textContent).toBe("Вторая цель");
    expect(card()?.textContent).toContain(t.step(1, 1));
    expect(buttonNamed(t.done)).toBeInstanceOf(HTMLButtonElement);
    expect(onAbort).not.toHaveBeenCalled();
  });

  it("6b. целей нет → onAbort, отметки нет", () => {
    const onDone = vi.fn();
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={onAbort} />);
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    expect(card()).toBeNull();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
  });

  it("7. цель удалили во время показа → при пересчёте слой закрыт через onAbort, inert снят", () => {
    const first = addTarget("first");
    const onDone = vi.fn();
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={onAbort} />);
    expect(card()).not.toBeNull();
    first.el.remove();
    act(() => void window.dispatchEvent(new Event("scroll")));
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    expect(card()).toBeNull();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
  });

  it("7b. цель первого шага пропала, вторая есть → показан следующий шаг", () => {
    const first = addTarget("first");
    addTarget("second", { top: 300, left: 20, width: 200, height: 48 });
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={onAbort} />);
    first.el.remove();
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(onAbort).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Вторая цель");
    expect(inert(document.querySelector('[data-guide="second"]') as Element)).toBe(false);
  });

  it("8. исключение в колбэке ResizeObserver → onAbort, inert снят, ошибка в logger.error", () => {
    const first = addTarget("first");
    const onDone = vi.fn();
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={onAbort} />);
    expect(FakeResizeObserver.all.length).toBeGreaterThan(0);
    first.el.getBoundingClientRect = () => {
      throw new Error("layout failed");
    };
    const observer = FakeResizeObserver.all[0];
    act(() => observer.callback([], observer as unknown as ResizeObserver));
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    expect(card()).toBeNull();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("9. открыто окно [role=dialog][aria-modal=true] → слой не показывается, onAbort не вызывается", () => {
    addTarget("first");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    const onDone = vi.fn();
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={onAbort} />);
    expect(card()).toBeNull();
    expect(onAbort).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    expect(document.activeElement).toBe(before);
  });

  it("10a. waitForOverlays: окно закрылось через 300 мс → слой показан", () => {
    vi.useFakeTimers();
    addTarget("first");
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("data-state", "closed");
    document.body.append(sheet);
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={onAbort} waitForOverlays />);
    expect(card()).toBeNull();
    act(() => void vi.advanceTimersByTime(300));
    expect(card()).toBeNull();
    sheet.remove();
    act(() => void vi.advanceTimersByTime(50));
    expect(card()).not.toBeNull();
    expect(onAbort).not.toHaveBeenCalled();
  });

  it("10b. waitForOverlays: окно не закрылось за 1500 мс → onAbort", () => {
    vi.useFakeTimers();
    addTarget("first");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={onAbort} waitForOverlays />);
    act(() => void vi.advanceTimersByTime(1400));
    expect(onAbort).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(200));
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
  });

  it("11. prefers-reduced-motion → слой без анимации: карточка и затемнение сразу в конечном виде", () => {
    addTarget("first");
    show(
      <MotionConfig reducedMotion="always">
        <Guide steps={STEPS} onDone={vi.fn()} onAbort={vi.fn()} />
      </MotionConfig>,
    );
    const layerCard = card();
    const hole = document.querySelector<HTMLElement>("[data-guide-hole]");
    for (const el of [layerCard, hole]) {
      expect(el?.style.opacity === "" || el?.style.opacity === "1").toBe(true);
      expect(el?.style.transform ?? "").toMatch(/^(none)?$/);
    }
  });

  it("12. перерисовка вызывающего с новым массивом шагов не перезапускает шаг: фокус и inert на месте", () => {
    addTarget("first");
    const onDone = vi.fn();
    const onAbort = vi.fn();
    show(<Guide steps={[...STEPS]} onDone={onDone} onAbort={onAbort} />);
    const skip = buttonNamed(t.skip);
    skip.focus();
    act(() => mounted?.root.render(<Guide steps={[...STEPS]} onDone={onDone} onAbort={onAbort} />));
    expect(document.activeElement).toBe(skip);
    expect(inert(before)).toBe(true);
    expect(onDone).not.toHaveBeenCalled();
    expect(onAbort).not.toHaveBeenCalled();
  });

  it("11b. без reduced-motion карточка появляется анимацией (из прозрачности)", () => {
    addTarget("first");
    show(
      <MotionConfig reducedMotion="never">
        <Guide steps={STEPS} onDone={vi.fn()} onAbort={vi.fn()} />
      </MotionConfig>,
    );
    expect(card()?.style.opacity).toBe("0");
  });

  it("13a. onDone вызывающего бросает → ошибка в logger.error, наружу не идёт, inert снят", () => {
    addTarget("first");
    const onDone = vi.fn(() => {
      throw new Error("caller failed");
    });
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={onAbort} />);
    click(buttonNamed(t.skip));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(onAbort).not.toHaveBeenCalled();
    expect(card()).toBeNull();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
  });

  it("13b. onAbort вызывающего бросает → ошибка в logger.error, наружу не идёт", () => {
    const onAbort = vi.fn(() => {
      throw new Error("caller failed");
    });
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={onAbort} />);
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
  });

  it("14. нажатие на цель, фокус упал на body (Safari) → фокус на цели", async () => {
    const first = addTarget("first");
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={vi.fn()} />);
    click(first.el);
    // Карточка с заголовком в фокусе размонтирована, кнопка по нажатию фокус не получила (как в Safari).
    expect(document.activeElement).toBe(document.body);
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.activeElement).toBe(first.el);
  });

  it("14b. нажатие на цель, действие цели само взяло фокус → фокус не перехватывается", async () => {
    const first = addTarget("first");
    first.el.addEventListener("click", () => other.setAttribute("tabindex", "-1"));
    first.el.addEventListener("click", () => other.focus());
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={vi.fn()} />);
    click(first.el);
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.activeElement).toBe(other);
  });

  it("15. крупный шрифт: карточка внизу не выше экрана над нижним меню, кнопки вне прокрутки", () => {
    vi.stubGlobal("innerHeight", 600);
    const bar = document.createElement("ul");
    bar.setAttribute("data-tab-bar", "");
    bar.getBoundingClientRect = () => ({ top: 510, left: 0, width: 360, height: 90, bottom: 600, right: 360, x: 0, y: 510, toJSON: () => ({}) }) as DOMRect;
    document.body.append(bar);
    addTarget("first", { top: 100, left: 20, width: 200, height: 400 });
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={vi.fn()} />);
    const layer = card();
    if (!layer) throw new Error("карточки нет");
    // Низ — над меню (90 + 16), высота — не больше экрана без меню и полей: верх карточки не уходит за экран.
    expect(layer.style.bottom).toBe("106px");
    expect(layer.style.maxHeight).toBe(`${600 - 90 - 2 * 16}px`);
    // Прокручивается текст, ряд кнопок закреплён: «Пропустить» видна без прокрутки.
    const scroll = layer.querySelector("[data-guide-scroll]");
    const actions = layer.querySelector("[data-guide-actions]");
    expect(scroll?.className).toContain("overflow-y-auto");
    expect(actions).not.toBeNull();
    expect(scroll?.contains(actions)).toBe(false);
    expect(actions?.textContent).toContain(t.skip);
    expect(layer.className).not.toContain("overflow-y-auto");
  });

  it("16a. вызывающий размонтировал слой во время показа (переход) → inert снят, колбэков нет", () => {
    addTarget("first");
    const onDone = vi.fn();
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={onDone} onAbort={onAbort} />);
    expect(inert(before)).toBe(true);
    mounted?.unmount();
    mounted = null;
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    expect(card()).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(onAbort).not.toHaveBeenCalled();
  });

  it("16b. размонтирован во время ожидания окна → ожидание отменено, onAbort не вызван", () => {
    vi.useFakeTimers();
    addTarget("first");
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("data-state", "open");
    document.body.append(sheet);
    const onAbort = vi.fn();
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={onAbort} waitForOverlays />);
    mounted?.unmount();
    mounted = null;
    act(() => void vi.advanceTimersByTime(2000));
    expect(onAbort).not.toHaveBeenCalled();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
  });

  it("17. ручной запуск: фокус, который окно вернуло после закрытия (setTimeout 0), запоминается — после «Пропустить» он там же", () => {
    vi.useFakeTimers();
    addTarget("first");
    const trigger = document.createElement("button");
    trigger.textContent = "Как это работает";
    page.append(trigger);
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("data-state", "closed");
    document.body.append(sheet);
    (document.activeElement as HTMLElement | null)?.blur();
    // Окно уходит из DOM в кадре раньше слоя; фокус на кнопку оно возвращает в setTimeout(0) (как FocusScope Radix).
    requestAnimationFrame(() => {
      sheet.remove();
      setTimeout(() => trigger.focus(), 0);
    });
    show(<Guide steps={STEPS} onDone={vi.fn()} onAbort={vi.fn()} waitForOverlays />);
    act(() => void vi.advanceTimersByTime(100));
    expect(card()).not.toBeNull();
    click(buttonNamed(t.skip));
    expect(document.activeElement).toBe(trigger);
  });
});

const CARDS: IntroCard[] = [
  { icon: FileText, title: "Опишите задачу", body: "Расскажите, что нужно сделать." },
  { icon: MessageSquare, title: "Мастера назовут цены", body: "Вы выбираете сами." },
  { icon: ShieldCheck, title: "Платите один раз", body: "Деньги в банке под защитой." },
  { icon: HandCoins, title: "Принимаете работу", body: "Мастер получает оплату." },
];

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const buttonIn = (root: ParentNode | null, name: string): HTMLButtonElement => {
  const found = [...(root?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
  if (!found) throw new Error(`нет кнопки «${name}»`);
  return found;
};
const escape = () =>
  act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

describe("Intro", () => {
  it.each(["desktop", "mobile"] as const)("4 карточки: «Дальше», на последней — «Начать», точки и «2 из 4» (%s)", (device) => {
    show(<Intro device={device} cards={CARDS} onClose={vi.fn()} />);
    const win = dialog();
    expect(win?.textContent).toContain(t.introLabel);
    expect(win?.textContent).toContain("Опишите задачу");
    expect(win?.textContent).toContain(t.of(1, 4));
    expect(win?.querySelectorAll("[data-intro-dot]")).toHaveLength(4);
    expect(buttonIn(win, t.skip)).toBeInstanceOf(HTMLButtonElement);

    click(buttonIn(win, t.next));
    expect(dialog()?.textContent).toContain("Мастера назовут цены");
    expect(dialog()?.textContent).toContain(t.of(2, 4));
    expect(document.activeElement?.textContent).toBe("Мастера назовут цены");
    expect(dialog()?.querySelectorAll("[data-intro-dot][data-current]")).toHaveLength(1);

    click(buttonIn(dialog(), t.next));
    click(buttonIn(dialog(), t.next));
    expect(dialog()?.textContent).toContain(t.of(4, 4));
    expect(buttonIn(dialog(), t.start)).toBeInstanceOf(HTMLButtonElement);
    expect([...(dialog()?.querySelectorAll("button") ?? [])].some((b) => b.textContent?.trim() === t.next)).toBe(false);
  });

  it("при открытии фокус на заголовке карточки", () => {
    show(<Intro device="desktop" cards={CARDS} onClose={vi.fn()} />);
    expect(document.activeElement?.textContent).toBe("Опишите задачу");
  });

  it("«Начать» → onClose один раз (повторное нажатие не повторяет)", () => {
    const onClose = vi.fn();
    show(<Intro device="desktop" cards={CARDS} onClose={onClose} />);
    for (let i = 0; i < 3; i++) click(buttonIn(dialog(), t.next));
    const start = buttonIn(dialog(), t.start);
    click(start);
    click(start);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(["desktop", "mobile"] as const)("«Пропустить» → onClose один раз (%s)", (device) => {
    const onClose = vi.fn();
    show(<Intro device={device} cards={CARDS} onClose={onClose} />);
    const skip = buttonIn(dialog(), t.skip);
    click(skip);
    click(skip);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(["desktop", "mobile"] as const)("Esc → onClose один раз (%s)", (device) => {
    const onClose = vi.fn();
    show(<Intro device={device} cards={CARDS} onClose={onClose} />);
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("крестик → onClose один раз", () => {
    const onClose = vi.fn();
    show(<Intro device="desktop" cards={CARDS} onClose={onClose} />);
    // Крестик — у окна `Dialog`, его имя — общее `kit.close`.
    click(buttonIn(dialog(), kit.close));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Milestone", () => {
  it.each(["desktop", "mobile"] as const)("галочка, заголовок, «что дальше», «Понятно» → onClose (%s)", (device) => {
    const onClose = vi.fn();
    show(<Milestone device={device} title="Работа принята" next="Мастер получит оплату." onClose={onClose} />);
    const win = dialog();
    expect(win?.querySelector("[data-milestone-check]")).not.toBeNull();
    expect(win?.textContent).toContain("Работа принята");
    expect(win?.textContent).toContain("Мастер получит оплату.");
    const ok = buttonIn(win, t.done);
    click(ok);
    click(ok);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Esc → onClose один раз", () => {
    const onClose = vi.fn();
    show(<Milestone device="desktop" title="Профиль готов" next="Покупатели видят ваш профиль." onClose={onClose} />);
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("анимация галочки не дольше 400 мс; без reduced-motion галочка появляется из прозрачности", () => {
    expect(CHECK_IN.duration).toBeLessThanOrEqual(0.4);
    show(
      <MotionConfig reducedMotion="never">
        <Milestone device="desktop" title="Профиль готов" next="Покупатели видят ваш профиль." onClose={vi.fn()} />
      </MotionConfig>,
    );
    expect(dialog()?.querySelector<HTMLElement>("[data-milestone-check]")?.style.opacity).toBe("0");
  });

  it("reduced-motion → галочка без анимации, сразу в конечном виде", () => {
    show(
      <MotionConfig reducedMotion="always">
        <Milestone device="desktop" title="Профиль готов" next="Покупатели видят ваш профиль." onClose={vi.fn()} />
      </MotionConfig>,
    );
    const check = dialog()?.querySelector<HTMLElement>("[data-milestone-check]");
    expect(check?.style.opacity === "" || check?.style.opacity === "1").toBe(true);
    expect(check?.style.transform ?? "").toMatch(/^(none)?$/);
  });

  it("в окне нет цифр, сумм и процентов (только переданные тексты и кнопки)", () => {
    show(<Milestone device="mobile" title="Деньги в банке под защитой" next="Мастер начнёт работу." onClose={vi.fn()} />);
    const out = dialog()?.textContent ?? "";
    expect(out).toContain("Деньги в банке под защитой");
    expect(out).not.toMatch(/[0-9%₸]/);
  });
});
