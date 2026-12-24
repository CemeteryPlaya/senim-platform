// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, submit, type Mounted } from "@/kit/test-utils";
import type { ActionResult } from "@/platform/action";

const h = vi.hoisted(() => ({
  resolve: vi.fn<(input: unknown) => Promise<ActionResult<void>>>(async () => ({ ok: true, data: undefined })),
  toast: vi.fn<(text: string) => void>(),
}));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh() {}, push() {} }) }));
vi.mock("@/kit", async (original) => ({ ...(await original<typeof import("@/kit")>()), toast: Object.assign(h.toast, { error: vi.fn() }) }));
vi.mock("../actions", () => ({ resolveRevocationAction: h.resolve }));
vi.mock("../../mfa/actions", () => ({ verifySecondFactorAction: vi.fn() }));

const { RevocationDecision } = await import("./RevocationDecision");

const t = ru.app.operatorQueues.consents;

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.clearAllMocks();
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const press = (label: string) => {
  const button = [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label);
  if (!button) throw new Error(`Нет кнопки «${label}»`);
  act(() => button.click());
};

/** Нажатие «Отзыв исполнен» в карточке: кнопка отправляет свою форму. */
async function complete(iinLast4: string | null = "1111", openDeals = 0): Promise<void> {
  mounted = mount(<RevocationDecision device="desktop" revocationId="r1" name="Сапаров Ерлан" iinLast4={iinLast4} openDeals={openDeals} />);
  const button = [...mounted.container.querySelectorAll("button")].find((b) => b.textContent === t.complete);
  submit(button?.form as HTMLFormElement);
  await settle();
}

describe("«Отзыв исполнен» — необратимо", () => {
  it("сначала окно с именем и концом ИИН; решение уходит один раз и только после подтверждения", async () => {
    await complete();
    expect(h.resolve).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("Сапаров Ерлан");
    expect(dialog()?.textContent).toContain(t.iin("1111"));

    press(t.confirm.submit);
    await settle();
    expect(h.resolve.mock.calls).toEqual([[{ revocationId: "r1", decision: "COMPLETED" }]]);
    expect(h.toast.mock.calls).toEqual([[t.completed]]);
  });

  it("у человека идут сделки — окно говорит об этом до решения; сделок нет — строки нет", async () => {
    await complete("1111", 2);
    expect(dialog()?.textContent).toContain("У человека 2 незавершённые сделки.");
    mounted?.unmount();
    await complete("1111", 0);
    expect(dialog()?.textContent).not.toContain("незаверш");
  });

  it("«Не сейчас» — согласие не тронуто; ИИН неизвестен — в окне только имя", async () => {
    await complete(null);
    expect(dialog()?.textContent).toContain(t.confirm.body("Сапаров Ерлан", null));
    press(t.confirm.cancel);
    await settle();
    expect(h.resolve).not.toHaveBeenCalled();
  });
});
