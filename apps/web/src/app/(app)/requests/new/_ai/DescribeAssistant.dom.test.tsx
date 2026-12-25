// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, type Mounted } from "@/kit/test-utils";

const { assist, apply, router } = vi.hoisted(() => ({ assist: vi.fn(), apply: vi.fn(), router: { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() } }));
vi.mock("./actions", () => ({ assistAction: assist, applyAssistAction: apply }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { DescribeAssistant } from "./DescribeAssistant";
import { memoryKey } from "../wizard-memory";

const t = ru.app.requests.wizard.ai.describe;
const room = { description: "старое", confirmed: true, files: [], design: [], removed: ["f1"] };

const style = { furnitureTypeSlug: null, customType: null, style: "loft", details: {}, wishes: "" };

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  sessionStorage.clear();
  vi.clearAllMocks();
});

const press = (name: string) => act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!.click());

/** Помощник разобрал текст в `draft`, человек перенёс поля в заявку. */
async function transfer(draft: object) {
  sessionStorage.setItem(memoryKey("r1", "start"), "{}");
  sessionStorage.setItem(memoryKey("r1", "room"), JSON.stringify(room));
  assist.mockResolvedValueOnce({ ok: true, data: { draft } });
  apply.mockResolvedValueOnce({ ok: true, data: undefined });
  mounted?.unmount();
  mounted = mount(<DescribeAssistant draftId="r1" types={[]} applied={false} />);
  await press(t.submit);
  await press(t.apply);
  expect(apply).toHaveBeenCalled();
}
const stored = () => JSON.parse(sessionStorage.getItem(memoryKey("r1", "room"))!);

it("перенёс пожелания — память первого шага и прежнее описание стёрты, прочее на шаге «Комната» остаётся", async () => {
  await transfer({ ...style, details: { facade: "ldsp" }, wishes: "Без ручек" });
  expect(sessionStorage.getItem(memoryKey("r1", "start"))).toBeNull();
  expect(stored()).toEqual({ confirmed: true, files: [], design: [], removed: ["f1"] });
});

it("перенёс только стиль — описание человека остаётся", async () => {
  await transfer(style);
  expect(stored()).toEqual(room);
});
