// @vitest-environment jsdom
import { act, Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockedFunction } from "vitest";
import { guides as text } from "@/i18n/ru/app/guides";
import { mount, type Mounted } from "@/kit/test-utils";
import type { GuideMountProps } from "./GuideMount";

/**
 * Граница ошибок подсказок (I1 итогового ревью B, R8): сбой отрисовки знакомства, «Готово», сценария или листа «Как это
 * работает» не доходит до `error.tsx` экрана. Ничего не показано, ошибка — в `logger.error`, отметки нет, экран на месте.
 * `runtime` падает при отрисовке всегда; лист — настоящий (с падающим `runtime` внутри), падающий лист подменяется в своём
 * тесте (`vi.doMock`: подмена через `vi.mock` с `importOriginal` пережила бы `vi.resetModules` вместе со старым контекстом).
 */

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("./actions", () => ({ markGuideAction: vi.fn(), unmarkGuidesOffAction: vi.fn(), guidesStateAction: vi.fn() }));
vi.mock("@/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("./runtime", () => ({
  GuideRuntime: () => {
    throw new Error("runtime: сбой отрисовки");
  },
}));
type Actions = typeof import("./actions");
let GuideMount: typeof import("./GuideMount").GuideMount;
let GuideProvider: typeof import("./GuideContext").GuideProvider;
let HowItWorksButton: typeof import("./HowItWorksButton").HowItWorksButton;
let mark: MockedFunction<Actions["markGuideAction"]>;
let state: MockedFunction<Actions["guidesStateAction"]>;
let logger: typeof import("@/platform/logger").logger;
let mounted: Mounted | null = null;

async function settle() {
  for (let i = 0; i < 5; i++) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

/** Внешняя граница — как `error.tsx` экрана: если сбой дошёл до неё, экрана нет. */
class ScreenBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p data-screen-error>упало</p> : this.props.children;
  }
}

const props = (over: Partial<GuideMountProps> = {}): GuideMountProps => ({
  device: "mobile",
  scenario: "buyer-home",
  role: "CLIENT",
  marks: [],
  intro: true,
  milestones: [],
  ...over,
});

async function render(children: ReactNode) {
  mounted = mount(
    <ScreenBoundary>
      <GuideProvider role="CLIENT" device="mobile" owner="user-a">
        <main>
          <p data-screen>Экран</p>
          {children}
        </main>
      </GuideProvider>
    </ScreenBoundary>,
  );
  await settle();
}

const screenIntact = () => {
  expect(document.querySelector("[data-screen-error]")).toBeNull();
  expect(document.querySelector("[data-screen]")).not.toBeNull();
};
const buttonNamed = (name: string) => {
  // Подпись строки листа — первый текст кнопки (дальше может идти шеврон и пометка для диктора).
  const found = [...document.querySelectorAll<HTMLElement>("button, a")].find((b) => (b.getAttribute("aria-label") ?? b.querySelector("span")?.textContent?.trim() ?? b.textContent?.trim()) === name);
  if (!found) throw new Error(`нет кнопки «${name}»`);
  return found;
};
const click = async (el: HTMLElement) => {
  act(() => el.click());
  await settle();
};

beforeEach(async () => {
  vi.resetModules();
  ({ GuideMount } = await import("./GuideMount"));
  ({ GuideProvider } = await import("./GuideContext"));
  ({ HowItWorksButton } = await import("./HowItWorksButton"));
  const actions = await import("./actions");
  mark = vi.mocked(actions.markGuideAction);
  state = vi.mocked(actions.guidesStateAction);
  ({ logger } = await import("@/platform/logger"));
  await import("./HowItWorksSheet");
  await import("./runtime");
  vi.stubGlobal("ResizeObserver", undefined);
  // React сообщает о пойманной границей ошибке в console.error — в тесте это шум.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  sessionStorage.clear();
  mark.mockResolvedValue({ ok: true, data: undefined });
  state.mockResolvedValue({ ok: true, data: { off: false } });
});

afterEach(() => {
  vi.doUnmock("./HowItWorksSheet");
  mounted?.unmount();
  mounted = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("граница ошибок подсказок", () => {
  it("GuideMount: runtime упал при отрисовке — экран на месте, logger.error, отметки нет", async () => {
    await render(<GuideMount {...props()} />);
    screenIntact();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(logger.error).toHaveBeenCalledWith("guides.render.failed", expect.objectContaining({ where: "screen" }));
    expect(mark).not.toHaveBeenCalled();
  });

  it("лист: запущенный из листа показ упал — экран и кнопка на месте, лист открывается снова, отметки нет", async () => {
    await render(
      <>
        <GuideMount {...props({ marks: ["guide:buyer-home", "intro:CLIENT"] })} />
        <HowItWorksButton variant="title" />
      </>,
    );
    await click(buttonNamed(text.button));
    // Код листа грузится `import()` при первом нажатии.
    await vi.waitFor(() => buttonNamed(text.sheet.intro), { timeout: 2000 });
    await click(buttonNamed(text.sheet.intro));
    await vi.waitFor(() => expect(logger.error).toHaveBeenCalledWith("guides.render.failed", expect.objectContaining({ where: "launch" })), { timeout: 2000 });
    screenIntact();
    expect(mark).not.toHaveBeenCalled();
    await click(buttonNamed(text.button));
    await vi.waitFor(() => buttonNamed(text.sheet.intro), { timeout: 2000 });
  });

  it("кнопка: лист упал при отрисовке — экран и кнопка на месте, logger.error", async () => {
    vi.resetModules();
    vi.doMock("./HowItWorksSheet", () => ({
      HowItWorksSheet: () => {
        throw new Error("лист: сбой отрисовки");
      },
    }));
    ({ GuideProvider } = await import("./GuideContext"));
    ({ HowItWorksButton } = await import("./HowItWorksButton"));
    ({ logger } = await import("@/platform/logger"));
    mark = vi.mocked((await import("./actions")).markGuideAction);
    await render(<HowItWorksButton variant="title" />);
    await click(buttonNamed(text.button));
    screenIntact();
    expect(logger.error).toHaveBeenCalledWith("guides.render.failed", expect.objectContaining({ where: "sheet" }));
    expect(buttonNamed(text.button)).toBeDefined();
    expect(mark).not.toHaveBeenCalled();
  });
});
