// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { findTarget, liveSteps, overlayOpen, placeCard, type GuideStep } from "./guide-logic";

const rect = (top: number, left: number, width: number, height: number) => ({ top, left, width, height, bottom: top + height });
const phone = { width: 390, height: 844, bottomInset: 0 };
const card = { width: 358, height: 200 };

describe("placeCard", () => {
  it("под целью, если сверху нет места", () => {
    const place = placeCard(rect(60, 16, 358, 48), card, phone);
    expect(place).not.toBe("bottom");
    if (place === "bottom") return;
    // Под «окном»: низ цели (108) + отступ окна 8 + зазор 8.
    expect(place.top).toBe(124);
    expect(place.left).toBe(16);
  });

  it("над целью у нижнего меню: под ней места нет", () => {
    const withMenu = { ...phone, bottomInset: 90 };
    const place = placeCard(rect(640, 16, 358, 48), card, withMenu);
    expect(place).not.toBe("bottom");
    if (place === "bottom") return;
    expect(place.top + card.height).toBeLessThanOrEqual(640 - 8);
    expect(place.top).toBe(640 - 16 - 200);
  });

  it("карточка не выходит за поля экрана по горизонтали", () => {
    const narrow = { width: 300, height: 200 };
    const desktop = { width: 1280, height: 800, bottomInset: 0 };
    const atRight = placeCard(rect(100, 1200, 60, 40), narrow, desktop);
    expect(atRight).toEqual({ top: 156, left: 1280 - 16 - 300 });
    const atLeft = placeCard(rect(100, 0, 40, 40), narrow, desktop);
    expect(atLeft).toEqual({ top: 156, left: 16 });
  });

  it("NaN → внизу экрана", () => {
    expect(placeCard(rect(Number.NaN, 16, 100, 48), card, phone)).toBe("bottom");
    expect(placeCard(rect(60, 16, 100, 48), { width: 358, height: Number.NaN }, phone)).toBe("bottom");
    expect(placeCard(rect(60, 16, 100, 48), card, { ...phone, height: Number.POSITIVE_INFINITY })).toBe("bottom");
  });

  it("нулевой прямоугольник цели → внизу экрана", () => {
    expect(placeCard(rect(0, 0, 0, 0), card, phone)).toBe("bottom");
  });

  it("крупная карточка (крупный шрифт) → внизу экрана", () => {
    // Не помещается ни под целью, ни над ней.
    expect(placeCard(rect(300, 16, 358, 200), { width: 358, height: 420 }, phone)).toBe("bottom");
    // Шире экрана без полей.
    expect(placeCard(rect(60, 16, 100, 48), { width: 380, height: 100 }, phone)).toBe("bottom");
  });
});

describe("цели в DOM", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  /** Элемент с `data-guide` и подменённым прямоугольником (в jsdom он всегда нулевой). */
  const target = (key: string, box: { width: number; height: number }) => {
    const el = document.createElement("div");
    el.setAttribute("data-guide", key);
    el.getBoundingClientRect = () => ({ ...rect(10, 10, box.width, box.height), x: 10, y: 10, right: 10 + box.width, toJSON: () => ({}) });
    document.body.append(el);
    return el;
  };
  const steps: GuideStep[] = [
    { target: "a", title: "A", body: "a" },
    { target: "b", title: "B", body: "b" },
    { target: "c", title: "C", body: "c" },
  ];

  it("liveSteps пропускает отсутствующую цель и цель с нулевым прямоугольником", () => {
    target("a", { width: 0, height: 0 });
    target("c", { width: 100, height: 48 });
    expect(liveSteps(steps, document).map((s) => s.target)).toEqual(["c"]);
  });

  it("liveSteps: цель удалена из DOM — шага нет", () => {
    const a = target("a", { width: 100, height: 48 });
    expect(liveSteps(steps, document).map((s) => s.target)).toEqual(["a"]);
    a.remove();
    expect(liveSteps(steps, document)).toEqual([]);
  });

  it("findTarget берёт видимую из двух версий (телефон и компьютер)", () => {
    target("a", { width: 0, height: 0 });
    const visible = target("a", { width: 100, height: 48 });
    expect(findTarget(document, "a")).toBe(visible);
  });
});

describe("overlayOpen", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  const add = (html: string) => {
    const box = document.createElement("div");
    box.innerHTML = html;
    document.body.append(box);
  };

  it("видит [role=dialog][aria-modal=true]", () => {
    add('<div role="dialog" aria-modal="true"></div>');
    expect(overlayOpen(document)).toBe(true);
  });

  it("видит dialog[open], закрытый <dialog> — нет", () => {
    add("<dialog></dialog>");
    expect(overlayOpen(document)).toBe(false);
    add("<dialog open></dialog>");
    expect(overlayOpen(document)).toBe(true);
  });

  it("видит окна kit (Radix и vaul без aria-modal), в том числе пока окно закрывается", () => {
    add('<div role="dialog" data-state="closed"></div>');
    expect(overlayOpen(document)).toBe(true);
    document.body.replaceChildren();
    add('<div role="menu" data-state="open"></div>');
    expect(overlayOpen(document)).toBe(true);
  });

  it("пустая страница и карточка самой подсказки (role=dialog без aria-modal и data-state) — окна нет", () => {
    expect(overlayOpen(document)).toBe(false);
    add('<div role="dialog" aria-labelledby="t"></div>');
    expect(overlayOpen(document)).toBe(false);
  });
});
