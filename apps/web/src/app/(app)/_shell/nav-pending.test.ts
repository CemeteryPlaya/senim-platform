import { describe, expect, it } from "vitest";
import { nextPending, shownHref } from "./nav-pending";

describe("вкладка выбирается в момент касания (useLinkStatus)", () => {
  it("начат переход — линза у нажатой вкладки, а не у текущего адреса", () => {
    const pending = nextPending(null, "/deals", true);
    expect(pending).toBe("/deals");
    expect(shownHref(pending, "/")).toBe("/deals");
  });

  it("переход закончен — снова по адресу (он уже новый)", () => {
    expect(nextPending("/deals", "/deals", false)).toBeNull();
    expect(shownHref(null, "/deals")).toBe("/deals");
  });

  it("быстрые нажатия подряд: конец первого перехода не сбрасывает второй", () => {
    let pending = nextPending(null, "/deals", true);
    pending = nextPending(pending, "/chats", true);
    pending = nextPending(pending, "/deals", false);
    expect(pending).toBe("/chats");
  });

  it("ссылки без перехода при монтировании ничего не меняют", () => {
    expect(nextPending(null, "/profile", false)).toBeNull();
    expect(shownHref(null, undefined)).toBeUndefined();
  });
});
