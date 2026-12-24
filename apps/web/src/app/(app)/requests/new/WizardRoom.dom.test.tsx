// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { files as filesTexts } from "@/i18n/ru/files";
import { mount, submit, type Mounted } from "@/kit/test-utils";
import { getRedirectError } from "next/dist/client/components/redirect";

// Загрузка по умолчанию не завершается: путь файла в хранилище здесь не проверяется.
vi.mock("./actions", () => ({ saveStepAction: vi.fn() }));
vi.mock("../../_upload/actions", () => ({
  createUploadAction: vi.fn(() => new Promise(() => undefined)),
  finalizeUploadAction: vi.fn(),
  discardUploadAction: vi.fn(),
}));
vi.mock("next/navigation", async (importActual) => ({ ...(await importActual<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import { createUploadAction } from "../../_upload/actions";
import { saveStepAction } from "./actions";
import { WizardRoom } from "./WizardRoom";
import { memoryKey, unsavedStep } from "./wizard-memory";

const d = ru.app.requests.wizard.room.design;
const base = { draftId: "r1", like: null, executor: null, index: 2, back: { href: "/requests/new?draft=r1&step=segment", label: "Назад" }, direct: null, device: "mobile" as const };
const saved = [
  { id: "f1", src: "/f/f1.pdf", kind: "pdf" as const, n: 1 },
  { id: "f2", src: "/f/f2.pdf", kind: "pdf" as const, n: 2 },
];

let mounted: Mounted | null = null;
beforeEach(() => {
  // jsdom не создаёт адреса blob: — загрузчику нужен только какой-то адрес превью.
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.clearAllMocks();
  sessionStorage.clear();
});

const container = () => (mounted as Mounted).container;
const checkbox = () => container().querySelector<HTMLInputElement>('input[type="checkbox"][name="designContactsConfirmed"]');
/** Выбор файлов в загрузчике проекта (его `accept` принимает PDF). */
function pick(file: File) {
  const input = container().querySelector<HTMLInputElement>('input[type="file"][accept*="application/pdf"]');
  if (!input) throw new Error("нет выбора файлов проекта");
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
}
const removeButton = (name: string) =>
  [...container().querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.includes(name)) as HTMLButtonElement;

describe("шаг «Помещение»: отметка о контактах в файлах проекта", () => {
  it("сохранённая отметка стоит; новый файл проекта снимает её — нужно подтвердить заново", async () => {
    mounted = mount(<WizardRoom base={base} photos={[]} description="" design={saved} designConfirmed />);
    expect(checkbox()?.checked).toBe(true);

    pick(new File(["%PDF"], "план.pdf", { type: "application/pdf" }));
    await act(async () => void (await Promise.resolve()));

    expect(checkbox()?.checked).toBe(false);
    act(() => checkbox()?.click());
    expect(checkbox()?.checked).toBe(true);
  });

  it("удаление файла проекта отметку не снимает", () => {
    mounted = mount(<WizardRoom base={base} photos={[]} description="" design={saved} designConfirmed />);
    act(() => removeButton(d.pdf(1)).click());
    expect(checkbox()?.checked).toBe(true);
  });

  it("без файлов отметки нет; первый файл — отметка не стоит", async () => {
    mounted = mount(<WizardRoom base={base} photos={[]} description="" design={[]} designConfirmed={false} />);
    expect(checkbox()).toBeNull();
    pick(new File(["%PDF"], "план.pdf", { type: "application/pdf" }));
    await act(async () => void (await Promise.resolve()));
    expect(checkbox()?.checked).toBe(false);
  });
});

describe("шаг «Помещение»: файл не загрузился", () => {
  const refusals = () => [...container().querySelectorAll('[role="alert"]')].filter((node) => node.textContent === filesTexts.uploader.unfinished);

  it("«Дальше» нажимается и объясняет у своего загрузчика, шаг не сохраняется; «Назад» — тоже", async () => {
    vi.mocked(createUploadAction).mockResolvedValueOnce({ ok: false, code: "VALIDATION", error: "Файл повреждён" });
    mounted = mount(<WizardRoom base={base} photos={[]} description="Кухня у окна" design={saved} designConfirmed />);
    pick(new File(["%PDF"], "план.pdf", { type: "application/pdf" }));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve))));
    const next = container().querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(next?.getAttribute("aria-busy")).not.toBe("true");
    expect(refusals()).toHaveLength(0);

    submit(container().querySelector("form") as HTMLFormElement);
    expect(refusals()).toHaveLength(1);
    const section = document.activeElement;
    expect(section?.querySelector('input[type="file"][accept*="application/pdf"]')).toBeTruthy();
    expect(section?.contains(refusals()[0] ?? null)).toBe(true);

    act(() => (section as HTMLElement).blur());
    act(() => [...container().querySelectorAll("a")].find((a) => a.getAttribute("href") === base.back.href)?.click());
    expect(document.activeElement).toBe(section);
    expect(saveStepAction).not.toHaveBeenCalled();
    expect(container().querySelector("textarea")?.value).toBe("Кухня у окна");
  });
});

describe("шаг «Помещение»: память шага", () => {
  const KEY = memoryKey("r1", "room");
  const HOUR = 3_600_000;
  type Page = { photos?: { id: string; src: string }[]; description?: string };
  const openStep = ({ photos = [], description = "" }: Page = {}) => {
    mounted?.unmount();
    mounted = mount(<WizardRoom base={base} photos={photos} description={description} design={[]} designConfirmed={false} />);
  };
  const photoIds = () => [...container().querySelectorAll<HTMLInputElement>('input[name="photoFileIds"]')].map((i) => i.value);
  const textarea = () => container().querySelector("textarea") as HTMLTextAreaElement;
  const form = () => container().querySelector("form") as HTMLFormElement;
  const stored = () => JSON.parse(sessionStorage.getItem(KEY) ?? "null");
  const file = (id: string, hoursAgo: number, sent: boolean) => ({ id, name: `${id}.jpg`, url: `/${id}`, at: Date.now() - hoursAgo * HOUR, sent });
  const remember = (patch: object) => sessionStorage.setItem(KEY, JSON.stringify({ description: "", confirmed: false, files: [], design: [], removed: [], ...patch }));

  it("ничего не тронуто — в память ничего не пишется", () => {
    openStep({ photos: [{ id: "f1", src: "/f1" }], description: "с сервера" });
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("описание переживает перезагрузку и уход по вкладке; ответ сервера без памяти — как есть", () => {
    openStep({ description: "с сервера" });
    expect(textarea().value).toBe("с сервера");
    act(() => {
      // Мимо отслеживания React, как настоящий ввод: `edit` из kit работает только с input.
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(textarea(), "Кухня у окна");
      textarea().dispatchEvent(new Event("input", { bubbles: true }));
    });
    openStep({ description: "с сервера" });
    expect(textarea().value).toBe("Кухня у окна");
  });

  it("«назад» браузера после «Дальше»: прежняя страница без фото — фото из памяти, и давно прикреплённое тоже", () => {
    remember({ description: "текст", files: [file("new", 1, false), file("old", 30, false), file("attached", 30, true)] });
    openStep();
    expect(photoIds()).toEqual(["new", "attached"]);
    expect(textarea().value).toBe("текст");
  });

  it("фото есть и на сервере, и в памяти — показано один раз, со свежей ссылкой", () => {
    remember({ files: [file("f1", 1, true)] });
    openStep({ photos: [{ id: "f1", src: "/fresh" }] });
    expect(photoIds()).toEqual(["f1"]);
    expect(container().querySelector("li img")?.getAttribute("src")).toBe("/fresh");
  });

  it("убранное сохранённое фото прежняя страница не возвращает", () => {
    openStep({ photos: [{ id: "f1", src: "/f1" }, { id: "f2", src: "/f2" }] });
    act(() => (container().querySelector("li button") as HTMLButtonElement).click());
    expect(photoIds()).toEqual(["f2"]);
    openStep({ photos: [{ id: "f1", src: "/f1" }, { id: "f2", src: "/f2" }] });
    expect(photoIds()).toEqual(["f2"]);
  });

  it("«Дальше» память не стирает и помечает файлы прикреплёнными; отказ сервера возвращает как было", async () => {
    remember({ files: [file("a", 1, false), file("b", 1, true)] });
    let answer: (value: unknown) => void = () => {};
    vi.mocked(saveStepAction).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve as typeof answer)));
    openStep();
    submit(form());
    expect(vi.mocked(saveStepAction).mock.calls[0][0].step).toMatchObject({ photoFileIds: ["a", "b"] });
    expect(stored().files.map((f: { sent: boolean }) => f.sent)).toEqual([true, true]);
    await act(async () => answer({ ok: false, code: "CONFLICT", error: "Не вышло" }));
    expect(stored().files.map((f: { sent: boolean }) => f.sent)).toEqual([false, true]);
  });

  it("связь оборвалась на «Дальше»: файл снова не прикреплён, шаг не сохранён; переход после сохранения — не обрыв", async () => {
    remember({ files: [file("a", 1, false)] });
    openStep();
    vi.mocked(saveStepAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await act(async () => submit(form()));
    expect(stored().files[0].sent).toBe(false);
    expect(unsavedStep("r1", 4)).toBe("room");

    vi.mocked(saveStepAction).mockRejectedValueOnce(getRedirectError("/requests/new?draft=r1&step=place", "push"));
    await act(async () => submit(form()));
    expect(stored().files[0].sent).toBe(true);
    expect(unsavedStep("r1", 4)).toBeNull();
  });

  it("испорченная память шага не ломает", () => {
    for (const saved of ["{", "null", '{"files":null,"design":{},"removed":"x"}']) {
      sessionStorage.setItem(KEY, saved);
      openStep({ photos: [{ id: "f1", src: "/f1" }], description: "с сервера" });
      expect(photoIds()).toEqual(["f1"]);
      expect(textarea().value).toBe("с сервера");
    }
  });
});
