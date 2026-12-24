// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { edit, mount, submit, type Mounted } from "@/kit/test-utils";
import type { ActionResult } from "@/platform/action";

const { search } = vi.hoisted(() => ({ search: vi.fn<(input: unknown) => Promise<ActionResult<unknown>>>() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh() {}, push() {} }) }));
vi.mock("@/modules/operator", async () => ({ ...(await import("@/modules/operator/schemas")), listOperatorDeals: async () => [] }));
vi.mock("../../_shell/auth", () => ({ pageHref: () => "/operator/deals", requireOperator: async () => ({}) }));
vi.mock("./actions", () => ({ searchDealsAction: search }));

const { default: DealsPage } = await import("./page");

const t = ru.app.operatorDeals;
const DEAL = { id: "d1", number: 26, title: "Кухня", status: "READY", clientName: "Проверкина Раушан", executorName: "ИП «Арман»" };

let mounted: Mounted;
beforeEach(async () => {
  mounted = mount(await DealsPage({ searchParams: Promise.resolve({}) }));
});
afterEach(() => {
  mounted.unmount();
  vi.clearAllMocks();
});

const field = (name: string) => mounted.container.querySelector<HTMLInputElement>(`input[name="${name}"]`) as HTMLInputElement;
const shown = () => mounted.container.textContent ?? "";

describe("поиск по номеру: запрос уходит в адрес страницы", () => {
  it("телефон, набранный сюда по ошибке, браузер не отправит; номер сделки и пустое поле — отправит", () => {
    const form = field("deal").form as HTMLFormElement;
    for (const [value, sent] of [["87071234567", false], ["7071234567", false], ["26", true], ["", true]] as const) {
      field("deal").value = value;
      expect(!form.noValidate && !form.checkValidity(), value).toBe(!sent);
    }
  });
});

describe("поиск по имени и телефону", () => {
  async function find(q: string, answer: ActionResult<unknown> | Error): Promise<void> {
    if (answer instanceof Error) search.mockRejectedValueOnce(answer);
    else search.mockResolvedValueOnce(answer);
    edit(field("q"), q, { data: q });
    submit(field("q").form as HTMLFormElement);
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
  }

  it("найденное — ссылкой на сделку, статус теми же словами, что в таблице; ничего нет — и подсказка о телефоне", async () => {
    await find("Раушан", { ok: true, data: [DEAL] });
    expect(search).toHaveBeenCalledWith({ q: "Раушан" });
    expect(shown()).toContain(t.list.search.found(1));
    expect(mounted.container.querySelector('a[href="/operator/deals/d1"]')?.textContent).toContain(t.dealStatus.READY);

    await find("Раушан", { ok: true, data: [{ ...DEAL, awaitsBank: true }] });
    expect(mounted.container.querySelector('a[href="/operator/deals/d1"]')?.textContent).toContain(t.settledByDispute);

    await find("9456", { ok: true, data: [] });
    expect(mounted.container.querySelector('a[href="/operator/deals/d1"]')).toBeNull();
    expect(mounted.container.querySelector('[role="status"]')?.textContent).toBe(t.list.search.none);
  });

  it("ошибка нового поиска или сбой связи — прежнего ответа на экране нет", async () => {
    const error = ru.operator.validation.dealSearch;
    for (const failed of [{ ok: false, code: "VALIDATION", error, fieldErrors: { q: [error] } } satisfies ActionResult<unknown>, new TypeError("Failed to fetch")]) {
      await find("Раушан", { ok: true, data: [DEAL] });
      expect(shown()).toContain(t.list.search.found(1));
      await find("", failed);
      expect(shown()).not.toContain(t.list.search.found(1));
      expect(mounted.container.querySelector('a[href="/operator/deals/d1"]')).toBeNull();
      expect(mounted.container.querySelector('[role="alert"]')).not.toBeNull();
    }
  });
});
