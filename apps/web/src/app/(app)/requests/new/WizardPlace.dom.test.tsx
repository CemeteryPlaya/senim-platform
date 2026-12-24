// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { edit, hydrate, mount, press, submit, type Mounted } from "@/kit/test-utils";
import { addDays, todayAstana } from "@/platform/astana";

const { save } = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("./actions", () => ({ saveStepAction: save }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import { WizardPlace, type PlaceInitial } from "./WizardPlace";
import { memoryKey } from "./wizard-memory";

const t = ru.app.requests.wizard.place;
const city = ru.app.kit.cityList;
const base = { draftId: "r1", like: null, executor: null, index: 3, back: { href: "/requests/new?draft=r1&step=room", label: "Назад" }, direct: null };
const KEY = memoryKey("r1", "place");

let mounted: Mounted | null = null;
beforeEach(() => save.mockReturnValue(new Promise(() => undefined)));
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  sessionStorage.clear();
  save.mockReset();
});

const screen = (initial: PlaceInitial) => <WizardPlace base={base} initial={initial} />;
const form = () => document.querySelector("form")!;
const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!;
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent);
const sent = (name: string) => new FormData(form()).get(name);

describe("шаг «Где и когда?»: выбор снимает ошибку поля", () => {
  it("пустой город: ошибка у поля; город из полного списка её снимает", () => {
    mounted = mount(screen({ city: "", desiredDate: "" }));
    submit(form());
    expect(alerts()).toEqual([ru.requests.validation.cityRequired]);
    act(() => button(city.open).click());
    const row = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent === "Костанай")!;
    act(() => row.click());
    expect(alerts()).toEqual([]);
    expect(sent("city")).toBe("Костанай");
  });

  it("прошедшая дата: ошибка у поля; «Через 2 месяца» её снимает, дата видна в поле", () => {
    mounted = mount(screen({ city: "Астана", desiredDate: "2026-01-10" }));
    submit(form());
    expect(alerts()).toEqual([t.datePast]);
    act(() => button(t.quickDates.twoMonths).click());
    expect(alerts()).toEqual([]);
    expect(sent("desiredDate")).toBe(addDays(todayAstana(), 60));
    expect(document.querySelector('[data-field="desiredDate"]')?.textContent).toMatch(/ 202\d$/);
    act(() => button(t.quickDates.noRush).click());
    expect(sent("desiredDate")).toBe("");
  });

  it("поле города: автозаполнение выключено — это место доставки, а не адрес человека", () => {
    mounted = mount(screen({ city: "", desiredDate: "" }));
    expect(field("city").autocomplete).toBe("off");
    act(() => field("city").focus());
    edit(field("city"), "шым");
    press(field("city"), "ArrowDown");
    press(field("city"), "Enter");
    expect(sent("city")).toBe("Шымкент");
  });
});

describe("шаг «Где и когда?»: выбранное до гидратации", () => {
  it("дата важнее сохранённого ввода, город — из него", () => {
    const early = addDays(todayAstana(), 5);
    sessionStorage.setItem(KEY, JSON.stringify({ city: "Тараз", desiredDate: "" }));
    mounted = hydrate(screen({ city: "", desiredDate: "" }), () => {
      field("desiredDate").value = early;
    });
    expect([sent("city"), sent("desiredDate")]).toEqual(["Тараз", early]);
    expect(JSON.parse(sessionStorage.getItem(KEY) ?? "null")).toEqual({ city: "Тараз", desiredDate: early });
  });
});
