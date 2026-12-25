// @vitest-environment jsdom
import { act, Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockedFunction } from "vitest";
import { buyerGuides } from "@/i18n/ru/app/buyer-guides";
import { kit } from "@/i18n/ru/app/kit";
import { mount, type Mounted } from "@/kit/test-utils";
import type { GuideKey } from "@/modules/guides";
import type { GuideMountProps } from "./GuideMount";

/**
 * Очередь показа за одну загрузку экрана (спека 2026-12-15, §4.1–§4.5): знакомство, иначе «Готово», иначе сценарий —
 * не больше одного окна. Отметки — фоном через `fireMark` (настоящий `fire.ts`, подменён только server action).
 */

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("./actions", () => ({ markGuideAction: vi.fn(), unmarkGuidesOffAction: vi.fn(), guidesStateAction: vi.fn() }));
vi.mock("@/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

/**
 * Память вкладки — модульная: каждый тест берёт свежие модули (`vi.resetModules` в `beforeEach`), иначе закрытое в
 * одном тесте скрывало бы окно в следующем. `runtime` грузится `import()` из того же свежего реестра.
 */
let GuideMount: typeof import("./GuideMount").GuideMount;
let GuideProvider: typeof import("./GuideContext").GuideProvider;
let useGuides: typeof import("./GuideContext").useGuides;
let closeInTab: typeof import("./memory").closeInTab;
let mark: MockedFunction<typeof import("./actions").markGuideAction>;
let logger: typeof import("@/platform/logger").logger;
const t = kit.guide;
const reload = vi.fn();

let mounted: Mounted | null = null;

/** Загрузка `runtime` — `import()`: даём промисам и таймерам отработать. */
async function settle() {
  for (let i = 0; i < 5; i++) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

const props = (over: Partial<GuideMountProps> = {}): GuideMountProps => ({
  device: "desktop",
  scenario: "buyer-home",
  role: "CLIENT",
  marks: [],
  intro: false,
  milestones: [],
  ...over,
});

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p data-boundary-error>упало</p> : this.props.children;
  }
}

async function show(over: Partial<GuideMountProps> = {}, extra?: ReactNode) {
  mounted = mount(
    <Boundary>
      <main>
        <p data-screen>Экран</p>
        {extra}
        <GuideMount {...props(over)} />
      </main>
    </Boundary>,
  );
  await settle();
}

/** Цель на разметке с прямоугольником (в jsdom он нулевой). */
function addTarget(key: string) {
  const el = document.createElement("button");
  el.setAttribute("data-guide", key);
  el.textContent = key;
  el.getBoundingClientRect = () => ({ top: 100, left: 20, width: 200, height: 48, bottom: 148, right: 220, x: 20, y: 100, toJSON: () => ({}) }) as DOMRect;
  document.body.append(el);
  return el;
}

const dialogText = () => [...document.querySelectorAll('[role="dialog"]')].map((d) => d.textContent ?? "").join(" ");
const introShown = () => dialogText().includes(buyerGuides.intro[0].title);
const guideCard = () => document.querySelector("[data-guide-card]");
const buttonNamed = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
  if (!found) throw new Error(`нет кнопки «${name}»`);
  return found;
};
const click = (el: Element) => act(() => (el as HTMLElement).click());
const marked = () => mark.mock.calls.map(([key]) => key);
const MILESTONE = { key: "milestone:paid:d1" as GuideKey, title: "Деньги в банке под защитой", next: "Мастер начнёт работу." };

beforeEach(async () => {
  vi.resetModules();
  ({ GuideMount } = await import("./GuideMount"));
  ({ GuideProvider, useGuides } = await import("./GuideContext"));
  ({ closeInTab } = await import("./memory"));
  mark = vi.mocked((await import("./actions")).markGuideAction);
  ({ logger } = await import("@/platform/logger"));
  // Первая загрузка модуля в vitest — сотни миллисекунд; дальше `import()` из GuideMount берёт его из того же реестра.
  await import("./runtime");
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  vi.stubGlobal("ResizeObserver", undefined);
  vi.stubGlobal("location", { ...window.location, reload });
  sessionStorage.clear();
  mark.mockResolvedValue({ ok: true, data: undefined });
});

afterEach(async () => {
  mounted?.unmount();
  mounted = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("очередь показа", () => {
  it("1. знакомство первым: intro и нет intro:CLIENT — Intro, сценарий не показан", async () => {
    addTarget("home-primary");
    await show({ intro: true });
    expect(introShown()).toBe(true);
    expect(guideCard()).toBeNull();
  });

  it("2. знакомство уже было — первое «Готово», не сценарий", async () => {
    addTarget("home-primary");
    await show({ intro: true, marks: ["intro:CLIENT"], milestones: [MILESTONE, { ...MILESTONE, key: "milestone:accepted:d1", title: "Работа принята" }] });
    expect(introShown()).toBe(false);
    expect(dialogText()).toContain(MILESTONE.title);
    expect(dialogText()).not.toContain("Работа принята");
    expect(guideCard()).toBeNull();
  });

  it("3. ни знакомства, ни «Готово» — сценарий экрана; при guide:<id> — ничего", async () => {
    addTarget("home-primary");
    await show();
    expect(guideCard()?.textContent).toContain(buyerGuides.scenarios["buyer-home"][0].title);
    mounted?.unmount();
    document.body.replaceChildren();
    addTarget("home-primary");
    await show({ marks: ["guide:buyer-home"] });
    expect(guideCard()).toBeNull();
  });

  it("guides:off → ничего, в том числе «Готово»", async () => {
    addTarget("home-primary");
    await show({ intro: true, marks: ["guides:off"], milestones: [MILESTONE] });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(guideCard()).toBeNull();
    expect(mark).not.toHaveBeenCalled();
  });

  it("«Не показывать подсказки» в этой вкладке (контекст) важнее отметок, с которыми пришёл экран", async () => {
    addTarget("home-primary");
    function TurnOff() {
      const guides = useGuides();
      guides?.setOffChoice(true);
      return null;
    }
    mounted = mount(
      <GuideProvider role="CLIENT" device="desktop" owner="user-a">
        <TurnOff />
      </GuideProvider>,
    );
    await settle();
    mounted.root.render(
      <GuideProvider role="CLIENT" device="desktop" owner="user-a">
        <TurnOff />
        <GuideMount {...props({ milestones: [MILESTONE] })} />
      </GuideProvider>,
    );
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(guideCard()).toBeNull();
  });

  it("закрытый в этой вкладке ключ не показывается, хотя проп его не содержит («Назад» из кэша роутера)", async () => {
    addTarget("home-primary");
    closeInTab("intro:CLIENT");
    closeInTab("milestone:paid:d1");
    closeInTab("guide:buyer-home");
    await show({ intro: true, milestones: [MILESTONE] });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(guideCard()).toBeNull();
  });

  it("открытое окно над страницей → ничего не показано", async () => {
    addTarget("home-primary");
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("data-state", "open");
    document.body.append(sheet);
    await show({ intro: true });
    expect(introShown()).toBe(false);
    await show({ marks: ["intro:CLIENT"], intro: true, milestones: [MILESTONE] });
    expect(dialogText()).not.toContain(MILESTONE.title);
    await show();
    expect(guideCard()).toBeNull();
    expect(mark).not.toHaveBeenCalled();
  });
});

describe("отметки", () => {
  it.each([
    ["«Пропустить»", () => click(buttonNamed(t.skip))],
    ["Esc", () => act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })))],
    // Крестик — у окна `Dialog`, его имя — общее `kit.close`.
    ["крестик", () => click(buttonNamed(kit.close))],
  ])("закрытие Intro (%s) → fireMark(intro:CLIENT) один раз", async (_name, close) => {
    await show({ intro: true });
    expect(introShown()).toBe(true);
    await close();
    await settle();
    expect(marked()).toEqual(["intro:CLIENT"]);
  });

  it("«Начать» на последней карточке → fireMark(intro:EXECUTOR) у мастера", async () => {
    await show({ role: "EXECUTOR", scenario: null, intro: true });
    for (let i = 0; i < 3; i++) click(buttonNamed(t.next));
    click(buttonNamed(t.start));
    await settle();
    expect(marked()).toEqual(["intro:EXECUTOR"]);
  });

  it("закрытие «Готово» → fireMark со своим ключом", async () => {
    await show({ milestones: [MILESTONE] });
    click(buttonNamed(t.done));
    await settle();
    expect(marked()).toEqual(["milestone:paid:d1"]);
  });

  it("onDone у Guide → fireMark(guide:<id>)", async () => {
    addTarget("home-primary");
    await show();
    click(buttonNamed(t.skip));
    await settle();
    expect(marked()).toEqual(["guide:buyer-home"]);
  });

  it("onAbort у Guide (целей на странице нет) → отметки нет", async () => {
    await show();
    expect(guideCard()).toBeNull();
    expect(mark).not.toHaveBeenCalled();
  });

  it("markGuideAction отклонён → экран на месте, ошибки в границе нет, без перезагрузки", async () => {
    mark.mockRejectedValue(new TypeError("Failed to fetch"));
    await show({ intro: true });
    click(buttonNamed(t.skip));
    await settle();
    expect(document.querySelector("[data-screen]")).not.toBeNull();
    expect(document.querySelector("[data-boundary-error]")).toBeNull();
    expect(logger.warn).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("router.refresh не вызывается", async () => {
    addTarget("home-primary");
    await show();
    click(buttonNamed(t.skip));
    await settle();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("после закрытия в этой загрузке экрана второе окно не открывается", async () => {
    addTarget("home-primary");
    await show({ intro: true, milestones: [MILESTONE] });
    click(buttonNamed(t.skip));
    await settle();
    expect(dialogText()).not.toContain(MILESTONE.title);
    expect(guideCard()).toBeNull();
  });
});

describe("регистрация экрана в контексте", () => {
  it("GuideMount регистрирует сценарий и отметку off, снимает по своему токену", async () => {
    const seen: { value: ReturnType<typeof import("./GuideContext").useGuides> } = { value: null };
    function Probe() {
      seen.value = useGuides();
      return null;
    }
    const tree = (screens: ReactNode) => (
      <GuideProvider role="CLIENT" device="mobile" owner="user-a">
        <Probe />
        {screens}
      </GuideProvider>
    );
    mounted = mount(tree(<GuideMount key="a" {...props({ marks: ["guides:off", "guide:buyer-home"] })} />));
    await settle();
    expect(seen.value?.screen).toEqual({ scenario: "buyer-home", role: "CLIENT", off: true });

    // Новый экран зарегистрировался раньше, чем старый ушёл: старый не снимает чужую регистрацию.
    act(() =>
      mounted?.root.render(
        tree(
          <>
            <GuideMount key="a" {...props({ marks: ["guides:off", "guide:buyer-home"] })} />
            <GuideMount key="b" {...props({ scenario: "buyer-deal", marks: ["guide:buyer-deal"] })} />
          </>,
        ),
      ),
    );
    await settle();
    expect(seen.value?.screen).toEqual({ scenario: "buyer-deal", role: "CLIENT", off: false });
    act(() => mounted?.root.render(tree(<GuideMount key="b" {...props({ scenario: "buyer-deal", marks: ["guide:buyer-deal"] })} />)));
    await settle();
    expect(seen.value?.screen).toEqual({ scenario: "buyer-deal", role: "CLIENT", off: false });

    act(() => mounted?.root.render(tree(null)));
    await settle();
    expect(seen.value?.screen).toBeNull();
  });
});

describe("память вкладки — у человека (выход без перезагрузки, I1 ревью B3)", () => {
  /** Человек закрыл сценарий главной в своей оболочке; затем оболочка ушла (выход — server action, вкладка жива). */
  async function closedBy(owner: string) {
    mounted = mount(
      <GuideProvider role="CLIENT" device="desktop" owner={owner}>
        <p>Экран</p>
      </GuideProvider>,
    );
    await settle();
    closeInTab("guide:buyer-home");
    mounted.unmount();
    mounted = null;
  }

  async function screenOf(owner: string) {
    mounted = mount(
      <GuideProvider role="CLIENT" device="desktop" owner={owner}>
        <GuideMount {...props()} />
      </GuideProvider>,
    );
    await settle();
  }

  it("закрыто человеком A → в той же вкладке вошёл B: сценарий показан", async () => {
    addTarget("home-primary");
    await closedBy("user-a");
    await screenOf("user-b");
    expect(guideCard()).not.toBeNull();
  });

  it("закрыто человеком A → оболочка A смонтирована снова: сценарий закрыт", async () => {
    addTarget("home-primary");
    await closedBy("user-a");
    await screenOf("user-a");
    expect(guideCard()).toBeNull();
  });

  it("человек сменился без смены оболочки (тот же провайдер, новый owner): память чужая", async () => {
    addTarget("home-primary");
    mounted = mount(
      <GuideProvider role="CLIENT" device="desktop" owner="user-a">
        <p>Экран</p>
      </GuideProvider>,
    );
    await settle();
    closeInTab("guide:buyer-home");
    act(() =>
      mounted?.root.render(
        <GuideProvider role="CLIENT" device="desktop" owner="user-b">
          <GuideMount {...props()} />
        </GuideProvider>,
      ),
    );
    await settle();
    expect(guideCard()).not.toBeNull();
  });
});
