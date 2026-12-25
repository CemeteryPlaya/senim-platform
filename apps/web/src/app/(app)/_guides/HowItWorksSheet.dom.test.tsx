// @vitest-environment jsdom
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockedFunction } from "vitest";
import { buyerGuides } from "@/i18n/ru/app/buyer-guides";
import { guides as text } from "@/i18n/ru/app/guides";
import { kit } from "@/i18n/ru/app/kit";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import { mount, type Mounted } from "@/kit/test-utils";
import type { Device } from "@/platform/device";
import type { GuideMountProps } from "./GuideMount";

/**
 * Лист «Как это работает» (спека 2026-12-15, §4.4) и кнопка, которая его открывает. Модули — свежие на каждый тест
 * (память вкладки и контекст модульные); лист и `runtime` грузятся `import()` из того же реестра.
 */

const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => nav.pathname,
}));
vi.mock("./actions", () => ({ markGuideAction: vi.fn(), unmarkGuidesOffAction: vi.fn(), guidesStateAction: vi.fn() }));
vi.mock("@/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

type Actions = typeof import("./actions");
let HowItWorksButton: typeof import("./HowItWorksButton").HowItWorksButton;
let GuideProvider: typeof import("./GuideContext").GuideProvider;
let GuideMount: typeof import("./GuideMount").GuideMount;
let mark: MockedFunction<Actions["markGuideAction"]>;
let unmark: MockedFunction<Actions["unmarkGuidesOffAction"]>;
let state: MockedFunction<Actions["guidesStateAction"]>;
let toastError: MockedFunction<(message: unknown) => unknown>;
let logger: typeof import("@/platform/logger").logger;

const reload = vi.fn();
let mounted: Mounted | null = null;

async function settle() {
  for (let i = 0; i < 5; i++) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

const screenProps = (over: Partial<GuideMountProps> = {}): GuideMountProps => ({
  device: "mobile",
  scenario: "buyer-home",
  role: "CLIENT",
  // Сценарий уже пройден: автопоказа нет, лист запускает его вручную.
  marks: ["guide:buyer-home"],
  intro: false,
  milestones: [],
  ...over,
});

async function render(children: ReactNode, device: Device = "mobile", role: "CLIENT" | "EXECUTOR" = "CLIENT") {
  mounted = mount(
    <GuideProvider role={role} device={device} owner="user-a">
      <main>
        <p data-screen>Экран</p>
        {children}
      </main>
    </GuideProvider>,
  );
  await settle();
}

const howButton = () => {
  const found = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === text.button);
  if (!found) throw new Error("нет кнопки «Как это работает»");
  return found;
};
const sheet = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.textContent?.includes(text.sheet.intro)) ?? null;
const item = (name: string) => {
  const root = sheet();
  const found = [...(root?.querySelectorAll<HTMLElement>("button, a") ?? [])].find((el) => el.textContent?.trim() === name);
  if (!found) throw new Error(`нет пункта «${name}»`);
  return found;
};
const items = () => [...(sheet()?.querySelectorAll<HTMLElement>("li") ?? [])].map((li) => li.textContent?.trim());
const click = async (el: Element) => {
  act(() => (el as HTMLElement).click());
  await settle();
};

function addTarget(key: string) {
  const el = document.createElement("button");
  el.setAttribute("data-guide", key);
  el.textContent = key;
  el.getBoundingClientRect = () => ({ top: 100, left: 20, width: 200, height: 48, bottom: 148, right: 220, x: 20, y: 100, toJSON: () => ({}) }) as DOMRect;
  document.body.append(el);
  return el;
}

beforeEach(async () => {
  vi.resetModules();
  ({ HowItWorksButton } = await import("./HowItWorksButton"));
  ({ GuideProvider } = await import("./GuideContext"));
  ({ GuideMount } = await import("./GuideMount"));
  const actions = await import("./actions");
  mark = vi.mocked(actions.markGuideAction);
  unmark = vi.mocked(actions.unmarkGuidesOffAction);
  state = vi.mocked(actions.guidesStateAction);
  ({ logger } = await import("@/platform/logger"));
  const kitModule = await import("@/kit");
  toastError = vi.spyOn(kitModule.toast, "error") as unknown as MockedFunction<(message: unknown) => unknown>;
  // Первая загрузка модулей в vitest — долгая; дальше `import()` берёт их из того же реестра.
  await import("./HowItWorksSheet");
  await import("./runtime");
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  vi.stubGlobal("ResizeObserver", undefined);
  vi.stubGlobal("location", { ...window.location, reload });
  sessionStorage.clear();
  nav.pathname = "/";
  mark.mockResolvedValue({ ok: true, data: undefined });
  unmark.mockResolvedValue({ ok: true, data: undefined });
  state.mockResolvedValue({ ok: true, data: { off: false } });
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("кнопка «Как это работает»", () => {
  it("без контекста подсказок (гость, сотрудник, шаги анкеты) — ничего", async () => {
    const { mount: plain } = await import("@/kit/test-utils");
    mounted = plain(<HowItWorksButton variant="nav" />);
    expect(mounted.container.innerHTML).toBe("");
  });

  it.each(["title", "nav", "compact"] as const)("%s: цель подсказки how-it-works, имя «Как это работает», иконка «?», ≥ 48 px", async (variant) => {
    await render(<HowItWorksButton variant={variant} />, variant === "nav" ? "desktop" : "mobile");
    const button = howButton();
    expect(button.getAttribute("data-guide")).toBe("how-it-works");
    expect(button.className).toContain("min-h-control");
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("row (пункт HelpBlock): своя подпись, без цели подсказки — на странице цель одна", async () => {
    await render(<HowItWorksButton variant="row" />);
    const row = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text.helpItem);
    expect(row).toBeDefined();
    expect(document.querySelector("[data-guide]")).toBeNull();
  });

  it("compact на компьютере не рисуется: там кнопка уже в шапке", async () => {
    await render(<HowItWorksButton variant="compact" />, "desktop");
    expect(document.querySelector("button")).toBeNull();
  });
});

describe("лист «Как это работает»", () => {
  it("экран со сценарием: 4 пункта по порядку §4.4; «Помощь и вопросы» — ссылка на /help", async () => {
    await render(
      <>
        <GuideMount {...screenProps()} />
        <HowItWorksButton variant="title" />
      </>,
    );
    await click(howButton());
    expect(items()).toEqual([text.sheet.screen, text.sheet.intro, text.sheet.help, text.sheet.off]);
    expect(item(text.sheet.help).getAttribute("href")).toBe("/help");
    // Отметка guides:off пришла с экрана — сервер не спрашиваем.
    expect(state).not.toHaveBeenCalled();
  });

  it("экран без GuideMount: пункта 1 нет, пункт 4 — после ответа guidesStateAction", async () => {
    let answer: (value: Awaited<ReturnType<Actions["guidesStateAction"]>>) => void = () => undefined;
    state.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await render(<HowItWorksButton variant="title" />);
    await click(howButton());
    expect(items()).toEqual([text.sheet.intro, text.sheet.help]);
    act(() => answer({ ok: true, data: { off: true } }));
    await settle();
    expect(items()).toEqual([text.sheet.intro, text.sheet.help, text.sheet.on]);
    expect(state).toHaveBeenCalledTimes(1);
  });

  it("guidesStateAction упал — пункт 4 молча не показан: без тоста и без перезагрузки", async () => {
    state.mockRejectedValue(new TypeError("Failed to fetch"));
    await render(<HowItWorksButton variant="title" />);
    await click(howButton());
    expect(items()).toEqual([text.sheet.intro, text.sheet.help]);
    expect(toastError).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("guidesStateAction у устаревшей вкладки — молча, даже без записи в журнал", async () => {
    state.mockRejectedValue(new UnrecognizedActionError("Server Action was not found on the server"));
    await render(<HowItWorksButton variant="title" />);
    await click(howButton());
    expect(items()).toEqual([text.sheet.intro, text.sheet.help]);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("«Не показывать подсказки» → markGuideAction(guides:off); пункт меняется на «Показывать снова», новый экран подсказок не показывает", async () => {
    await render(
      <>
        <GuideMount key="a" {...screenProps()} />
        <HowItWorksButton variant="title" />
      </>,
    );
    await click(howButton());
    await click(item(text.sheet.off));
    expect(mark).toHaveBeenCalledWith("guides:off");
    expect(items()).toContain(text.sheet.on);

    // Следующий экран пришёл со старыми отметками (без guides:off) — выбор в этой вкладке важнее.
    addTarget("deal-now");
    act(() =>
      mounted?.root.render(
        <GuideProvider role="CLIENT" device="mobile" owner="user-a">
          <GuideMount key="b" {...screenProps({ scenario: "buyer-deal", marks: [] })} />
          <HowItWorksButton variant="title" />
        </GuideProvider>,
      ),
    );
    await settle();
    expect(document.querySelector("[data-guide-card]")).toBeNull();
  });

  it("«Показывать подсказки снова» → unmarkGuidesOffAction", async () => {
    await render(
      <>
        <GuideMount {...screenProps({ marks: ["guide:buyer-home", "guides:off"] })} />
        <HowItWorksButton variant="title" />
      </>,
    );
    await click(howButton());
    await click(item(text.sheet.on));
    expect(unmark).toHaveBeenCalledTimes(1);
    expect(items()).toContain(text.sheet.off);
  });

  it("переключатель: отказ сервера — тост с его текстом; сбой связи — тост «Не удалось…»; пункт не меняется", async () => {
    mark.mockResolvedValueOnce({ ok: false, code: "RATE_LIMITED", error: "Слишком часто" });
    await render(
      <>
        <GuideMount {...screenProps()} />
        <HowItWorksButton variant="title" />
      </>,
    );
    await click(howButton());
    await click(item(text.sheet.off));
    expect(toastError).toHaveBeenCalledWith("Слишком часто");
    expect(items()).toContain(text.sheet.off);
    mark.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await click(item(text.sheet.off));
    expect(toastError).toHaveBeenCalledTimes(2);
    expect(items()).toContain(text.sheet.off);
  });

  it("переключатель у устаревшей вкладки — handleActionError: одна перезагрузка", async () => {
    mark.mockRejectedValueOnce(new UnrecognizedActionError("Server Action was not found on the server"));
    await render(
      <>
        <GuideMount {...screenProps()} />
        <HowItWorksButton variant="title" />
      </>,
    );
    await click(howButton());
    await click(item(text.sheet.off));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("«Показать подсказки этого экрана»: лист закрыт, сценарий запущен без учёта отметок", async () => {
    addTarget("home-primary");
    await render(
      <>
        <GuideMount {...screenProps()} />
        <HowItWorksButton variant="title" />
      </>,
    );
    expect(document.querySelector("[data-guide-card]")).toBeNull();
    await click(howButton());
    await click(item(text.sheet.screen));
    await vi.waitFor(() => expect(document.querySelector("[data-guide-card]")).not.toBeNull(), { timeout: 2000 });
    expect(sheet()).toBeNull();
    expect(document.querySelector("[data-guide-card]")?.textContent).toContain(buyerGuides.scenarios["buyer-home"][0].title);
  });

  it("идущий в мастера: на своей сделке покупателя — подсказки экрана, а «Как работает сервис» — знакомство мастера", async () => {
    addTarget("deal-now");
    await render(
      <>
        <GuideMount {...screenProps({ scenario: "buyer-deal", marks: ["guide:buyer-deal"] })} />
        <HowItWorksButton variant="title" />
      </>,
      "mobile",
      "EXECUTOR",
    );
    await click(howButton());
    await click(item(text.sheet.screen));
    await vi.waitFor(() => expect(document.querySelector("[data-guide-card]")?.textContent).toContain(buyerGuides.scenarios["buyer-deal"][0].title), { timeout: 2000 });

    act(() => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === kit.guide.skip || b.textContent?.trim() === kit.guide.done)?.click());
    await settle();
    await click(howButton());
    await click(item(text.sheet.intro));
    await vi.waitFor(() => expect(document.body.textContent).toContain(masterGuides.intro[0].title), { timeout: 2000 });
  });

  it("«Как работает сервис»: сначала лист уходит, потом знакомство — двух окон сразу нет; закрытие ставит отметку", async () => {
    await render(<HowItWorksButton variant="title" />);
    await click(howButton());
    await click(item(text.sheet.intro));
    await vi.waitFor(() => expect(document.body.textContent).toContain(buyerGuides.intro[0].title), { timeout: 2000 });
    expect(sheet()).toBeNull();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    act(() => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === kit.guide.skip)?.click());
    await settle();
    expect(mark).toHaveBeenCalledWith("intro:CLIENT");
  });

  it("переход на другой адрес снимает показ, запущенный из листа (Minor 3 итогового ревью B)", async () => {
    addTarget("home-primary");
    // Дерево то же (`render`), меняется только адрес: компоненты не перемонтируются.
    const tree = () => (
      <GuideProvider role="CLIENT" device="mobile" owner="user-a">
        <main>
          <p data-screen>Экран</p>
          <>
            <GuideMount {...screenProps()} />
            <HowItWorksButton variant="title" />
          </>
        </main>
      </GuideProvider>
    );
    await render(
      <>
        <GuideMount {...screenProps()} />
        <HowItWorksButton variant="title" />
      </>,
    );
    await click(howButton());
    await click(item(text.sheet.screen));
    await vi.waitFor(() => expect(document.querySelector("[data-guide-card]")).not.toBeNull(), { timeout: 2000 });
    // «Назад» браузера во время показа: цель прежнего экрана ещё в документе, но показ принадлежал прежнему адресу.
    nav.pathname = "/deals/42";
    act(() => mounted?.root.render(tree()));
    await settle();
    expect(document.querySelector("[data-guide-card]")).toBeNull();
    expect(mark).not.toHaveBeenCalled();
  });

  it("переход на другой адрес закрывает лист", async () => {
    await render(<HowItWorksButton variant="nav" />, "desktop");
    await click(howButton());
    expect(sheet()).not.toBeNull();
    nav.pathname = "/help";
    act(() =>
      mounted?.root.render(
        <GuideProvider role="CLIENT" device="desktop" owner="user-a">
          <HowItWorksButton variant="nav" />
        </GuideProvider>,
      ),
    );
    await vi.waitFor(() => expect(sheet()).toBeNull(), { timeout: 2000 });
  });
});
