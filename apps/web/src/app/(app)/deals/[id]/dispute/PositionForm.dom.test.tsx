// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, submit, type Mounted } from "@/kit/test-utils";

const send = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/kit", async (original) => ({ ...(await original<typeof import("@/kit")>()), toast }));
vi.mock("./actions", () => ({ submitPositionAction: send }));
const uploads = vi.hoisted(() => ({ fileIds: [] as string[] }));
vi.mock("../../../_upload/usePhotoUploads", () => ({
  usePhotoUploads: () => ({ items: [], fileIds: uploads.fileIds, blocked: null, add: vi.fn(), remove: vi.fn(), retry: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PositionForm, SupplementPosition } from "./PositionForm";

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  uploads.fileIds = [];
  vi.resetAllMocks();
});
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));

it.each([
  ["CLIENT", ru.app.deal.dispute.open],
  ["EXECUTOR", ru.app.masterDispute.open],
] as const)("«Дополнить» открывшего спор (%s): слова о дополнении, а не о позиции; фокус в поле", async (side, o) => {
  mounted = mount(<SupplementPosition disputeId="s1" side={side} />);
  const root = mounted.container;
  act(() => root.querySelector("button")?.click());
  await flush();
  expect(root.textContent).toContain("Дополнение");
  expect(root.textContent).toContain("Отправить дополнение");
  expect(root.textContent).not.toMatch(/позици/i);
  const field = root.querySelector("textarea") as HTMLTextAreaElement;
  expect(document.activeElement).toBe(field);

  // Короткий текст — подсказка о дополнении, ничего не ушло.
  submit(root.querySelector("form") as HTMLFormElement);
  await flush();
  expect(send).not.toHaveBeenCalled();
  expect(root.textContent).toContain(o.supplementForm.tooShort);
  expect(root.textContent).not.toMatch(/позици/i);
});

it("«Дополнить» — последнее на странице: раскрытая форма прокручивается к глазам и не остаётся под меню вкладок", async () => {
  const seen: { target: Element; options: unknown }[] = [];
  Element.prototype.scrollIntoView = function (this: Element, options) {
    seen.push({ target: this, options });
  };
  mounted = mount(<SupplementPosition disputeId="s1" side="CLIENT" />);
  await flush();
  expect(seen).toEqual([]);
  act(() => mounted?.container.querySelector("button")?.click());
  await flush();
  expect(seen).toHaveLength(1);
  expect(seen[0]?.options).toEqual({ block: "nearest" });
  expect(seen[0]?.target.querySelector("textarea")).not.toBeNull();
  // Запас снизу — панель вкладок и подложка: без него «ближайший край» — под меню.
  expect(seen[0]?.target.className.split(" ")).toContain("mobile:above-dock");
});

it.each([
  ["позиция", (key: string) => <PositionForm key={key} disputeId="s1" side="EXECUTOR" />],
  ["дополнение", (key: string) => <SupplementPosition key={key} disputeId="s1" side="CLIENT" />],
] as const)("%s: загрузчик фото с прежними подписями; фото уходят вместе с текстом", async (_name, form) => {
  uploads.fileIds = ["p1", "p2"];
  send.mockResolvedValue({ ok: true, data: undefined });
  mounted = mount(form("f"));
  const root = mounted.container;
  if (!root.querySelector("form")) act(() => root.querySelector("button")?.click());
  await flush();
  expect(root.textContent).toContain("Фото (необязательно)");
  expect(root.textContent).toContain("Добавить фото");
  const field = root.querySelector("textarea") as HTMLTextAreaElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, "Дверцы перекошены, видно на фото");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  submit(root.querySelector("form") as HTMLFormElement);
  await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith({ disputeId: "s1", position: "Дверцы перекошены, видно на фото", photoIds: ["p1", "p2"] });
});

it("тот, чьей позиции ждут, видит форму позиции", () => {
  mounted = mount(<PositionForm disputeId="s1" side="CLIENT" />);
  expect(mounted.container.textContent).toContain(ru.app.deal.dispute.open.positionForm.label);
  expect(mounted.container.textContent).toContain(ru.app.deal.dispute.open.positionForm.submit);
});
