// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, submit, type Mounted } from "@/kit/test-utils";

const send = vi.hoisted(() => vi.fn());
vi.mock("./actions", () => ({ leaveReviewAction: send }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn(), back: vi.fn() }), usePathname: () => "/deals/d1/review" }));

import { ReviewForm } from "./ReviewForm";

const t = ru.app.deal.review;

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.resetAllMocks();
});
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));

it("без оценки отзыв не уходит: ошибка прокручена к глазам, выбор оценки её снимает", async () => {
  const seen: Element[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    seen.push(this);
  };
  const showcase = { initial: { photos: true, price: false, address: "NONE", signature: "INITIAL" }, addressOptions: ["NONE", "CITY"] } as const;
  mounted = mount(<ReviewForm dealId="d1" dealTitle="Кухня" backHref="/deals/d1" showcase={showcase} device="mobile" />);
  const root = mounted.container;
  submit(root.querySelector("form") as HTMLFormElement);
  await flush();
  await flush();
  expect(send).not.toHaveBeenCalled();
  expect(root.textContent).toContain(t.errors.rating);
  expect(seen.length).toBeGreaterThan(0);

  act(() => (root.querySelector('input[name="rating"][value="5"]') as HTMLInputElement).click());
  await flush();
  expect(root.textContent).not.toContain(t.errors.rating);
});
