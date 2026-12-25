// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deal } from "@/i18n/ru/app/deal";
import { mount, type Mounted } from "@/kit/test-utils";

const locate = vi.hoisted(() => vi.fn());
vi.mock("../actions", () => ({ locateDealAddressAction: locate }));

import { PointField } from "./PointField";

const t = deal.address;
let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

function open(canFind: boolean) {
  const onChange = vi.fn();
  mounted = mount(<PointField value={null} onChange={onChange} city="Астана" address="ул. Достык, 5" canFind={canFind} device="mobile" />);
  return onChange;
}
const button = (label: string) => [...(mounted as Mounted).container.querySelectorAll("button")].find((b) => b.textContent === label);
const status = () => (mounted as Mounted).container.querySelector('[role="status"]')?.textContent;
async function find() {
  await act(async () => {
    button(t.findPoint)?.click();
    await new Promise((resolve) => setTimeout(resolve));
  });
}

describe("точка адреса сделки", () => {
  it("геокодер узнал только город — точку не ставим и честно говорим, что не нашли", async () => {
    locate.mockResolvedValue({ ok: true, data: { lat: 51.12, lng: 71.43, precision: "city" } });
    const onChange = open(true);
    await find();
    expect(onChange).not.toHaveBeenCalled();
    expect(status()).toBe(t.pointNotFound);
  });

  it("нашёл дом — точка указана", async () => {
    locate.mockResolvedValue({ ok: true, data: { lat: 51.12, lng: 71.43, precision: "address" } });
    const onChange = open(true);
    await find();
    expect(onChange).toHaveBeenCalledWith({ lat: 51.12, lng: 71.43 });
    expect(status()).toBe(t.pointSet);
  });

  it("геокодера нет — кнопки «Найти по адресу» нет, «Моё местоположение» есть", () => {
    open(false);
    expect(button(t.findPoint)).toBeUndefined();
    expect(button(t.locate)).toBeDefined();
  });
});
