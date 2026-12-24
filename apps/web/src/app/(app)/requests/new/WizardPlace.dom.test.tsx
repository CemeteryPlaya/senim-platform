// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { edit, hydrate, mount, press, submit, type Mounted } from "@/kit/test-utils";
import { addDays, todayAstana } from "@/platform/astana";

const { save, toAll, remove, router } = vi.hoisted(() => ({ save: vi.fn(), toAll: vi.fn(), remove: vi.fn(), router: { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() } }));
vi.mock("./actions", () => ({ saveStepAction: save, sendToAllAction: toAll, deleteDraftAction: remove }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { WizardPlace, type PlaceInitial } from "./WizardPlace";
import { memoryKey, unsavedStep } from "./wizard-memory";

const t = ru.app.requests.wizard.place;
const city = ru.app.kit.cityList;
const base = { draftId: "r1", like: null, executor: null, index: 3, back: { href: "/requests/new?draft=r1&step=room", label: "Назад" }, direct: null, device: "mobile" as const };
const KEY = memoryKey("r1", "place");

let mounted: Mounted | null = null;
beforeEach(() => save.mockReturnValue(new Promise(() => undefined)));
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  sessionStorage.clear();
  for (const fn of [save, toAll, remove, router.refresh, router.replace]) fn.mockReset();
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

describe("несохранённая правка шага", () => {
  const type = (value: string) => {
    act(() => field("city").focus());
    edit(field("city"), value);
  };

  it("метку ставит только человек: открытие и восстановление из памяти — нет; «Дальше» снимает, отказ возвращает", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ city: "Тараз", desiredDate: "" }));
    mounted = mount(screen({ city: "Астана", desiredDate: "" }));
    expect(sent("city")).toBe("Тараз");
    expect(unsavedStep("r1", 4)).toBeNull();
    type("Алматы");
    expect(unsavedStep("r1", 4)).toBe("place");

    let answer: (r: unknown) => void = () => undefined;
    save.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    submit(form());
    expect(unsavedStep("r1", 4)).toBeNull();
    await act(async () => answer({ ok: false, code: "INTERNAL", error: "Не вышло" }));
    expect(unsavedStep("r1", 4)).toBe("place");
  });
});

describe("прямая заявка: «Показать заявку всем мастерам»", () => {
  const all = t.toAll;
  const direct = (city: string, otherType = false) => (
    <WizardPlace base={{ ...base, direct: "Исполнитель №7" }} initial={{ city, desiredDate: "" }} target={{ city: "Астана", otherType }} />
  );
  const warning = () => document.querySelector('[role="status"]')?.textContent ?? "";

  it("заявка всем: кнопки нет", () => {
    mounted = mount(screen({ city: "Астана", desiredDate: "" }));
    expect(button(all.action)).toBeUndefined();
  });

  it("совпали город и вид мебели — кнопка без предупреждения; другой город или вид — с ним", () => {
    mounted = mount(direct("астана"));
    expect(button(all.action)).toBeDefined();
    expect(warning()).toBe("");
    act(() => field("city").focus());
    edit(field("city"), "Алматы");
    expect(warning()).toBe(`${all.otherCity("Астана")} ${all.advice}`);
    mounted.unmount();
    sessionStorage.clear();
    mounted = mount(direct("Астана", true));
    expect(warning()).toBe(`${all.otherType} ${all.advice}`);
  });

  it("после нажатия — ответ с фокусом вместо кнопки, экран перечитан; двойное нажатие — один вызов", async () => {
    let answer: (r: unknown) => void = () => undefined;
    toAll.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    mounted = mount(direct("Алматы"));
    act(() => button(all.action).click());
    act(() => document.querySelector<HTMLButtonElement>('button[aria-busy="true"]')!.click());
    await act(async () => answer({ ok: true, data: undefined }));
    expect(toAll).toHaveBeenCalledTimes(1);
    expect(toAll).toHaveBeenCalledWith({ requestId: "r1" });
    expect(document.activeElement?.textContent).toBe(all.done);
    expect(button(all.action)).toBeUndefined();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("отказ: кнопка остаётся", async () => {
    toAll.mockResolvedValueOnce({ ok: false, code: "CONFLICT", error: "Заявка уже отправлена" });
    mounted = mount(direct("Алматы"));
    await act(async () => button(all.action).click());
    expect(button(all.action)).toBeDefined();
  });
});

describe("«Удалить черновик»", () => {
  const w = ru.app.requests.wizard.remove;
  const confirm = () => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')].find((b) => b.textContent === w.action)!;

  it("после подтверждения — список заявок, ввод шагов забыт; без черновика кнопки нет", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ city: "Тараз", desiredDate: "" }));
    remove.mockResolvedValueOnce({ ok: true, data: undefined });
    mounted = mount(screen({ city: "", desiredDate: "" }));
    act(() => button(w.action).click());
    expect(remove).not.toHaveBeenCalled();
    await act(async () => confirm().click());
    expect(remove).toHaveBeenCalledWith({ requestId: "r1" });
    expect(router.replace).toHaveBeenCalledWith("/requests");
    expect(sessionStorage.getItem(KEY)).toBeNull();
    mounted.unmount();
    mounted = mount(<WizardPlace base={{ ...base, draftId: null }} initial={{ city: "", desiredDate: "" }} />);
    expect(button(w.action)).toBeUndefined();
  });

  it("заявку уже отправили в другой вкладке: отказ, экран перечитан, ввод остаётся", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ city: "Тараз", desiredDate: "" }));
    remove.mockResolvedValueOnce({ ok: false, code: "CONFLICT", error: "Заявка уже отправлена" });
    mounted = mount(screen({ city: "", desiredDate: "" }));
    act(() => button(w.action).click());
    await act(async () => confirm().click());
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.refresh).toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
  });
});
