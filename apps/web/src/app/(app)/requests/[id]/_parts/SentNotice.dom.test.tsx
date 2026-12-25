// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { mount, type Mounted } from "@/kit/test-utils";
import { SentNotice } from "./SentNotice";

let mounted: Mounted | null = null;
afterEach(() => mounted?.unmount());

it("заявка отправлена: ввод её шагов, первого шага и его ключ стёрты — следующая заявка чистая; пометка убрана из адреса", () => {
  const key = (name: string) => `senim.request-wizard:${name}`;
  for (const name of ["r1:room", "r1:room:unsaved", "new-1:start", "new-1:key", "r2:room"]) sessionStorage.setItem(key(name), "{}");
  window.history.replaceState(null, "", "/requests/r1?sent=1");
  mounted = mount(<SentNotice requestId="r1" title="Отправлена" text="Ждите" href="/requests/r1" />);
  expect(Object.keys(sessionStorage)).toEqual([key("r2:room")]);
  expect(window.location.search).toBe("");
  expect(mounted.container.textContent).toContain("Отправлена");
});
