// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntentLink } from "./IntentLink";
import { mount, type Mounted } from "./test-utils";

// Подмена next/link: проп `prefetch` виден атрибутом (настоящая ссылка его в разметку не пишет, а роутера в тесте нет).
vi.mock("next/link", () => ({
  default: ({ prefetch, href, ...rest }: ComponentProps<"a"> & { prefetch?: boolean | "auto" | null; href: string }) => (
    <a href={href} data-prefetch={String(prefetch)} {...rest} />
  ),
}));

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

function link(): HTMLAnchorElement {
  const el = mounted?.container.querySelector("a");
  if (!el) throw new Error("нет ссылки");
  return el;
}

describe("IntentLink: предзагрузка по намерению", () => {
  it("при монтировании — prefetch={false}", () => {
    mounted = mount(<IntentLink href="/deals/1">Сделка</IntentLink>);
    expect(link().dataset.prefetch).toBe("false");
    expect(link().getAttribute("href")).toBe("/deals/1");
  });

  it("после наведения или касания (pointerenter) — prefetch={null}", () => {
    const onPointerEnter = vi.fn();
    mounted = mount(
      <IntentLink href="/deals/1" onPointerEnter={onPointerEnter}>
        Сделка
      </IntentLink>,
    );
    // React собирает onPointerEnter из pointerover (вход в элемент извне).
    act(() => {
      link().dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    });
    expect(link().dataset.prefetch).toBe("null");
    expect(onPointerEnter).toHaveBeenCalledTimes(1);
  });

  it("после фокуса — prefetch={null}, свой onFocus вызывается", () => {
    const onFocus = vi.fn();
    mounted = mount(
      <IntentLink href="/deals/1" className="row" onFocus={onFocus}>
        Сделка
      </IntentLink>,
    );
    act(() => link().focus());
    expect(link().dataset.prefetch).toBe("null");
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(link().className).toBe("row");
  });
});
