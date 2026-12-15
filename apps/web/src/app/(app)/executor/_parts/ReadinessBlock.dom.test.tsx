// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import { mount, type Mounted } from "@/kit/test-utils";

vi.mock("../../_guides/actions", () => ({ markGuideAction: vi.fn(async () => ({ ok: true, data: undefined })) }));

import { markGuideAction } from "../../_guides/actions";
import { closedInTab } from "../../_guides/memory";
import { masterReadiness, type ReadinessInput } from "../../_home/master-home";
import { ReadinessBlock } from "./ReadinessBlock";
import { readinessView } from "./readiness-view";

/** Блок готовности профиля мастера (спека 2026-12-15, §4.5, R11): показ и отметка `progress:profile-partial` клиентом. */

const t = masterGuides.readiness;
const base: ReadinessInput = { docs: { kyc: "VERIFIED", payoutSet: true }, about: "О себе", publishedWorks: 1, offered: false };
const view = (over: Partial<ReadinessInput> = {}, primaryHref: string | null = null) => {
  const r = masterReadiness({ ...base, ...over, primaryHref });
  if (!r) throw new Error("нет готовности");
  return readinessView(r);
};
const mark = vi.mocked(markGuideAction);

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

// Порядок важен: память вкладки — модульная, отметка из первого показа остаётся до конца файла.
describe("ReadinessBlock", () => {
  it("100% — блока нет и отметки нет", () => {
    mounted = mount(<ReadinessBlock view={view({ publishedWorks: 3, offered: true })} />);
    expect(mounted.container.innerHTML).toBe("");
    expect(mark).not.toHaveBeenCalled();
    expect(closedInTab("progress:profile-partial")).toBe(false);
  });

  it("отметка — после показа, один раз за вкладку", () => {
    mounted = mount(<ReadinessBlock view={view()} />);
    expect(mark).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledWith("progress:profile-partial");
    expect(closedInTab("progress:profile-partial")).toBe(true);
    mounted.unmount();
    mounted = mount(<ReadinessBlock view={view({ about: "" })} />);
    expect(mark).toHaveBeenCalledTimes(1);
  });

  it("подпись «Профиль готов на N%» и полоса из одного расчёта; следующий шаг — одной строкой со ссылкой", () => {
    mounted = mount(<ReadinessBlock view={view()} />);
    const c = mounted.container;
    const block = c.querySelector('[data-guide="readiness"]');
    expect(block).not.toBeNull();
    expect(c.querySelector("h2")?.textContent).toBe(t.label(3, 5));
    expect(t.label(3, 5)).toBe("Профиль готов на 60%");
    const bar = c.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute("aria-valuenow")).toBe("3");
    expect(bar?.getAttribute("aria-valuemax")).toBe("5");
    expect(bar?.getAttribute("aria-label")).toBe(t.label(3, 5));
    const link = c.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/executor/portfolio");
    expect(link?.textContent).toBe(`${t.nextStep} ${t.items.works.action} — ${t.items.works.gain}`);
    expect(c.querySelectorAll("a")).toHaveLength(1);
  });

  it("следующий шаг совпадает с главным действием экрана — строка без ссылки", () => {
    mounted = mount(<ReadinessBlock view={view({ docs: { kyc: "NOT_SUBMITTED", payoutSet: true } }, "/executor/profile/kyc")} />);
    const c = mounted.container;
    expect(c.querySelector("a")).toBeNull();
    expect(c.textContent).toContain(`${t.nextStep} ${t.items.documents.action} — ${t.items.documents.gain}`);
  });
});
