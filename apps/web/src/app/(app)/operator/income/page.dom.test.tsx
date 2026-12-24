// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { html, mount, type Mounted } from "@/kit/test-utils";

vi.mock("@/modules/operator", () => ({
  incomePeriodSchema: { safeParse: (data: { from: string; to: string }) => ({ success: data.from <= data.to, data }), parse: (data: unknown) => data },
  incomeReport: async () => ({ rows: [], guaranteeTiyn: 0n, totalTiyn: 0n }),
}));
vi.mock("../../_shell/auth", () => ({ pageHref: () => "/operator/income", requireOperator: async () => ({}) }));

import IncomePage from "./page";

const t = ru.app.operatorDeals.income;
const page = (params: Record<string, string>) => IncomePage({ searchParams: Promise.resolve(params) });

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});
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

describe("период дохода", () => {
  it("даты из адреса стоят в разметке сервера", async () => {
    expect(served(html(await page({ from: "2027-01-10", to: "2027-01-20" })))).toEqual({ from: "2027-01-10", to: "2027-01-20" });
  });

  it("при отказе в полях остаётся то, что выбрал человек, а выгрузка — за показанный период", async () => {
    mounted = mount(await page({ from: "2026-12-01", to: "2026-10-01" }));
    expect(shown()).toEqual(["1 декабря 2026", "1 октября 2026"]);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(t.periodInvalid);
    expect(document.querySelector("a[download]")!.getAttribute("href")).not.toContain("2026-10-01");
  });

  it("переход к другому периоду меняет и выбранную, но не отправленную дату", async () => {
    mounted = mount(await page({ from: "2027-01-10", to: "2027-01-20" }));
    act(() => document.querySelector<HTMLElement>('[data-field="from"]')!.click());
    act(() => document.querySelector<HTMLElement>('[aria-label^="12 января 2027"]')!.click());
    expect(shown()).toEqual(["12 января 2027", "20 января 2027"]);
    const next = await page({ from: "2026-12-01", to: "2026-12-31" });
    act(() => mounted!.root.render(next));
    expect(shown()).toEqual(["1 декабря 2026", "31 декабря 2026"]);
  });
});
