// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it } from "vitest";
import { mount, type Mounted } from "./test-utils";
import { Uploader } from "./Uploader";

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const screen = (previewUrl: string) => <Uploader items={[{ id: "a", name: "Кухня", previewUrl, state: "done" }]} onAdd={() => {}} onRemove={() => {}} max={10} />;

it("ссылка на превью истекла: вместо значка битой картинки — ровная заглушка; новая ссылка показывается снова", () => {
  mounted = mount(screen("/expired"));
  const image = () => mounted?.container.querySelector("img");
  expect(image()?.getAttribute("src")).toBe("/expired");
  act(() => void image()?.dispatchEvent(new Event("error")));
  expect(image()).toBeNull();
  expect(mounted.container.querySelectorAll("li")).toHaveLength(1);
  act(() => mounted?.root.render(screen("/fresh")));
  expect(image()?.getAttribute("src")).toBe("/fresh");
});
