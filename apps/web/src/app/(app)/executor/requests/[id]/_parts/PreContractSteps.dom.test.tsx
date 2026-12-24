// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, submit, type Mounted } from "@/kit/test-utils";

const { schedule } = vi.hoisted(() => ({ schedule: vi.fn() }));
vi.mock("../actions", () => ({
  scheduleMeasurementAction: schedule,
  completeMeasurementAction: vi.fn(),
  confirmDepositAction: vi.fn(),
  measurementNoDealAction: vi.fn(),
  submitProjectAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/executor/requests/1" }));

import { ScheduleForm } from "./PreContractSteps";

const t = ru.app.masterPreContract.schedule;
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

let mounted: Mounted | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-10T07:00:00Z") });
  schedule.mockReturnValue(new Promise(() => undefined));
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  schedule.mockReset();
  vi.useRealTimers();
  // `vi.unstubAllEnvs()` прежний пояс не возвращает — следующие тесты пошли бы в поясе устройства.
  vi.stubEnv("TZ", ZONE);
});

const form = () => document.querySelector("form")!;
const parts = () => [...document.querySelectorAll<HTMLButtonElement>('[data-field="scheduledAt"]')];
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent);
const click = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());
function pickDate() {
  click(parts()[0]);
  click(document.querySelector('[aria-label^="15 января 2027"]'));
}
function pickTime(time: string) {
  click(parts()[1]);
  click([...document.querySelectorAll('[role="option"]')].find((el) => el.textContent === time));
}

describe("время замера: дата и время одним значением", () => {
  it("выбранная первой дата не исчезает; без времени отправки нет — ошибка у даты, выбор времени её снимает", () => {
    mounted = mount(<ScheduleForm offerId="o1" />);
    pickDate();
    expect(parts().map((el) => el.textContent)).toEqual(["15 января 2027", t.timePlaceholder]);
    submit(form());
    expect(schedule).not.toHaveBeenCalled();
    expect(alerts()).toEqual([t.required]);
    expect(parts().map((el) => el.getAttribute("aria-invalid"))).toEqual(["true", null]);
    pickTime("09:00");
    expect(alerts()).toEqual([]);
    expect(parts().map((el) => el.textContent)).toEqual(["15 января 2027", "09:00"]);
  });

  it("время — с 08:00 до 20:00 по полчаса, прошедший день не выбрать", () => {
    mounted = mount(<ScheduleForm offerId="o1" />);
    click(parts()[1]);
    const times = [...document.querySelectorAll('[role="option"]')].map((el) => el.textContent);
    expect(times).toHaveLength(25);
    expect([times[0], times[1], times.at(-1)]).toEqual(["08:00", "08:30", "20:00"]);
    click(parts()[0]);
    expect(document.querySelector('[aria-label^="9 января 2027"]')?.getAttribute("aria-disabled")).toBe("true");
  });

  it("время — по Астане, в каком бы поясе ни было устройство", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    mounted = mount(<ScheduleForm offerId="o1" />);
    pickTime("09:00");
    pickDate();
    submit(form());
    expect(schedule).toHaveBeenCalledWith({ offerId: "o1", scheduledAt: "2027-01-15T04:00:00.000Z" });
  });
});
