// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { edit, html, mount, type Mounted } from "@/kit/test-utils";

vi.mock("@/modules/operator", () => ({ auditFilterSchema: { safeParse: (data: unknown) => ({ success: true, data }) }, searchAudit: async () => ({ events: [], nextBefore: null }) }));
vi.mock("../../_shell/auth", () => ({ pageHref: () => "/operator/audit", requireOperator: async () => ({}) }));

import AuditPage from "./page";

const page = (params: Record<string, string>) => AuditPage({ searchParams: Promise.resolve(params) });

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});
const sent = () => Object.fromEntries(new FormData(document.querySelector("form")!));
const shown = () => [...document.querySelectorAll("[data-field]")].map((el) => el.textContent);
/** Что лежит в форме без JavaScript: разметка сервера, прочитанная браузером. */
function served(out: string): Record<string, FormDataEntryValue> {
  const box = document.createElement("div");
  box.innerHTML = out;
  const form = box.querySelector("form")!;
  expect(form.method).toBe("get");
  expect(form.querySelectorAll('input[type="date"]')).toHaveLength(2);
  return Object.fromEntries(new FormData(form));
}

describe("фильтры журнала", () => {
  it("значения из адреса стоят в разметке сервера: форма работает и без JavaScript", async () => {
    expect(served(html(await page({ from: "2027-01-10", action: "deal." })))).toMatchObject({ from: "2027-01-10", to: "", action: "deal." });
  });

  it("«Сбросить» — переход без перезагрузки — очищает и то, что человек уже успел поменять", async () => {
    mounted = mount(await page({ from: "2027-01-10", action: "deal." }));
    expect(shown()).toEqual(["10 января 2027", ru.app.kit.calendar.placeholder]);
    act(() => document.querySelector<HTMLElement>('[data-field="to"]')!.click());
    act(() => [...document.querySelectorAll<HTMLElement>('[role="gridcell"] button')].find((el) => el.tabIndex === 0)!.click());
    edit(document.querySelector<HTMLInputElement>('[name="action"]')!, "money.");
    expect(sent().to).not.toBe("");

    const cleared = await page({});
    act(() => mounted!.root.render(cleared));
    expect(new Set(Object.values(sent()))).toEqual(new Set([""]));
    expect(shown()).toEqual([ru.app.kit.calendar.placeholder, ru.app.kit.calendar.placeholder]);
  });
});
