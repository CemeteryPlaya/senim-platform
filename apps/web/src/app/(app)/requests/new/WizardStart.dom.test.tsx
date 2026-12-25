// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { hydrate, mount, submit, type Mounted } from "@/kit/test-utils";

vi.mock("./actions", () => ({ saveStepAction: vi.fn() }));
vi.mock("../../_upload/actions", () => ({ createUploadAction: vi.fn(), finalizeUploadAction: vi.fn(), discardUploadAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import { saveStepAction } from "./actions";
import { GuideProvider } from "../../_guides/GuideContext";
import { WizardRoom } from "./WizardRoom";
import { WizardStart } from "./WizardStart";

/** Цели подсказки «buyer-request-new» (спека 2026-12-15, §4.2): первый шаг мастера заявки и «Назад»; кнопка «Как это работает». */

const first = { draftId: null, like: null, executor: null, index: 0, back: { href: "/requests", label: "Заявки" }, direct: null, device: "mobile" as const };
const initial = { type: { main: "", sub: "", custom: "" }, style: null, advanced: { open: false, sizeKnown: false, width: "", height: "", depth: "", facade: "", countertop: "", hardware: "" } };
const types = [{ id: "t1", slug: "kitchen", name: "Кухня" }];

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  sessionStorage.clear();
});

const start = () => <WizardStart base={first} types={types} photos={{}} initial={initial} />;

describe("мастер заявки: цели подсказки", () => {
  it("первый шаг: «Шаг 1 из 5» с заголовком — request-step, «Назад» — request-back (сама ссылка), по одной", () => {
    mounted = mount(start());
    const c = mounted.container;
    const step = c.querySelectorAll('[data-guide="request-step"]');
    expect(step).toHaveLength(1);
    expect(step[0]?.querySelector("h1")?.textContent).toBe(ru.app.requests.wizard.start.title);
    expect(step[0]?.textContent).toContain(ru.app.kit.wizard.step(1, 5));
    const back = c.querySelectorAll('[data-guide="request-back"]');
    expect(back).toHaveLength(1);
    expect(back[0]?.tagName).toBe("A");
    expect(back[0]?.getAttribute("href")).toBe("/requests");
  });

  it("следующие шаги — без целей: сценарий идёт только на первом шаге", () => {
    mounted = mount(<WizardRoom base={{ ...first, draftId: "r1", index: 2 }} photos={[]} description="" design={[]} designConfirmed={false} />);
    expect(mounted.container.querySelector("[data-guide]")).toBeNull();
  });

  it("«Как это работает» — в строке заголовка шага на телефоне; на компьютере и без подсказок — нет", () => {
    const within = (device: "mobile" | "desktop") => (
      <GuideProvider role="CLIENT" device={device} owner="user-a">
        {start()}
      </GuideProvider>
    );
    mounted = mount(within("mobile"));
    const how = mounted.container.querySelector('[data-guide="how-it-works"]');
    expect(how?.getAttribute("aria-label")).toBe(ru.app.guides.button);
    expect(how?.closest("header")).not.toBeNull();
    mounted.unmount();
    mounted = mount(within("desktop"));
    expect(mounted.container.querySelector('[data-guide="how-it-works"]')).toBeNull();
    mounted.unmount();
    mounted = mount(start());
    expect(mounted.container.querySelector('[data-guide="how-it-works"]')).toBeNull();
  });
});

describe("первый шаг: один черновик на одну метку", () => {
  const save = vi.mocked(saveStepAction);
  const chosen = { ...initial, type: { ...initial.type, main: "t1" } };
  const send = async (style: string) => {
    mounted?.unmount();
    mounted = mount(<WizardStart base={first} types={types} photos={{}} initial={{ ...chosen, style }} />);
    await act(async () => submit(document.querySelector("form")!));
  };
  const keys = () => save.mock.calls.map(([input]) => input.clientKey);

  it("«назад» браузера и другой стиль — тот же ключ; черновик уже отправлен (CONFLICT) — следующий ключ новый", async () => {
    window.history.replaceState(null, "", "/requests/new?w=new-back");
    save.mockImplementation(() => new Promise(() => {}));
    await send("loft");
    await send("modern");
    expect(keys()[1]).toBe(keys()[0]);

    save.mockImplementation(async () => ({ ok: false as const, code: "CONFLICT" as const, error: "Заявка уже отправлена" }));
    await send("modern");
    await send("modern");
    expect(keys()[2]).toBe(keys()[0]);
    expect(keys()[3]).not.toBe(keys()[0]);
    save.mockReset();
  });
});

describe("мастер заявки: списки, выбранные до гидратации", () => {
  it("несколько списков сразу — не теряется ни один", () => {
    const open = { ...initial, advanced: { ...initial.advanced, open: true } };
    const list = (name: string) => document.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
    const early: Record<string, string> = {};
    mounted = hydrate(<WizardStart base={first} types={types} photos={{}} initial={open} />, () => {
      for (const name of ["facade", "hardware", "style"]) {
        list(name).selectedIndex = 2;
        early[name] = list(name).value;
      }
    });
    const sent = new FormData(document.querySelector("form")!);
    for (const [name, value] of Object.entries(early)) {
      expect(value, name).not.toBe("");
      expect(sent.get(name), name).toBe(value);
      expect(document.querySelector(`[data-field="${name}"]`)?.textContent, name).toBe(list(name).selectedOptions[0].text);
    }
  });
});

describe("«Указать размеры и материалы»", () => {
  const s = ru.app.requests.wizard.start;
  const more = () => [...document.querySelectorAll("button")].find((b) => b.textContent === s.more || b.textContent === s.less)!;

  it("нажатие раскрывает блок и поднимает его к верху; восстановленный из памяти страницу не двигает", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    mounted = mount(start());
    act(() => more().click());
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "start", behavior: "auto" });
    mounted.unmount();
    scroll.mockClear();
    mounted = mount(start());
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(scroll).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
