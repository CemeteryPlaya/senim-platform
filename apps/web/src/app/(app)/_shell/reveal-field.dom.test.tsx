// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, type Mounted } from "@/kit/test-utils";
import { RevealField } from "./RevealField";

let mounted: Mounted | null = null;
const scroll = vi.fn();

beforeEach(() => {
  // В jsdom прокрутки нет: подставляем и смотрим, кого и как прокрутили.
  HTMLElement.prototype.scrollIntoView = scroll;
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  scroll.mockReset();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

const focus = (selector: string) => act(() => document.querySelector<HTMLElement>(selector)?.focus());

describe("RevealField: поле в несколько строк не прячется под кнопкой и вкладками", () => {
  it("фокус на textarea прокручивает его к глазам, на однострочном поле — нет: его прокручивает браузер", () => {
    mounted = mount(
      <>
        <RevealField />
        <input name="price" />
        <textarea name="comment" />
      </>,
    );
    focus("input");
    expect(scroll).not.toHaveBeenCalled();
    focus("textarea");
    expect(scroll.mock.calls).toEqual([[{ block: "nearest" }]]);
    expect(scroll.mock.contexts[0]).toBe(document.querySelector("textarea"));
  });

  it("поле сообщения стоит у нижнего края само — лента при касании не уезжает", () => {
    mounted = mount(
      <>
        <RevealField />
        <form data-action-dock="">
          <textarea />
        </form>
      </>,
    );
    focus("textarea");
    expect(scroll).not.toHaveBeenCalled();
  });

  it("экран закрыт — слушателя не остаётся", () => {
    mounted = mount(<RevealField />);
    mounted.unmount();
    mounted = null;
    const field = document.body.appendChild(document.createElement("textarea"));
    act(() => field.focus());
    expect(scroll).not.toHaveBeenCalled();
    field.remove();
  });
});
