// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import { mount, type Mounted } from "@/kit/test-utils";

vi.mock("../../_guides/actions", () => ({ markGuideAction: vi.fn(async () => ({ ok: true, data: undefined })) }));
vi.mock("@/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { markGuideAction } from "../../_guides/actions";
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

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  mark.mockReset();
  mark.mockResolvedValue({ ok: true, data: undefined });
});

describe("ReadinessBlock", () => {
  it("100% — блока нет и отметки нет", () => {
    mounted = mount(<ReadinessBlock view={view({ publishedWorks: 3, offered: true })} seen={false} />);
    expect(mounted.container.innerHTML).toBe("");
    expect(mark).not.toHaveBeenCalled();
  });

  it("сервер отметку подтвердил (seen=true) — вызова нет, блок показан (лишнего вызова в каждой вкладке нет)", () => {
    mounted = mount(<ReadinessBlock view={view()} seen />);
    expect(mark).not.toHaveBeenCalled();
    expect(mounted.container.querySelector('[data-guide="readiness"]')).not.toBeNull();
  });

  it("сервер отметку не подтвердил (seen=false) — отметка после показа, одна за загрузку экрана", () => {
    mounted = mount(<ReadinessBlock view={view()} seen={false} />);
    expect(mark).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledWith("progress:profile-partial");
    // Та же загрузка экрана (новые данные, router.refresh) — второй отметки нет.
    act(() => mounted?.root.render(<ReadinessBlock view={view({ about: "" })} seen={false} />));
    expect(mark).toHaveBeenCalledTimes(1);
  });

  it("I2: отклонённый вызов → следующий показ блока (новая загрузка экрана) шлёт отметку снова; память вкладки не мешает", async () => {
    mark.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mounted = mount(<ReadinessBlock view={view()} seen={false} />);
    await flush();
    expect(mark).toHaveBeenCalledTimes(1);
    mounted.unmount();
    // Сервер отметку не получил — экран пришёл снова с seen=false.
    mounted = mount(<ReadinessBlock view={view()} seen={false} />);
    expect(mark).toHaveBeenCalledTimes(2);
  });

  it("подпись «Профиль готов на N%» и полоса из одного расчёта; следующий шаг — одной строкой со ссылкой", () => {
    mounted = mount(<ReadinessBlock view={view()} seen />);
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
    // Одна работа из трёх уже есть: зовём добавить оставшиеся две.
    expect(link?.textContent).toBe(`${t.nextStep} Добавьте ещё 2 работы в портфолио — ${t.items.works.gain}`);
    expect(c.querySelectorAll("a")).toHaveLength(1);
  });

  it("работ нет — «Добавьте 3 работы», две из трёх — «ещё 1 работу»", () => {
    expect(view({ publishedWorks: 0 }).next?.text).toBe(`${t.nextStep} ${t.items.works.action} — ${t.items.works.gain}`);
    expect(view({ publishedWorks: 2 }).next?.text).toBe(`${t.nextStep} Добавьте ещё 1 работу в портфолио — ${t.items.works.gain}`);
  });

  it("следующий шаг совпадает с главным действием экрана — строка без ссылки", () => {
    mounted = mount(<ReadinessBlock view={view({ docs: { kyc: "NOT_SUBMITTED", payoutSet: true } }, "/executor/profile/kyc")} seen />);
    const c = mounted.container;
    expect(c.querySelector("a")).toBeNull();
    expect(c.textContent).toContain(`${t.nextStep} ${t.items.documents.action} — ${t.items.documents.gain}`);
  });
});
