// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { count, mount, type Mounted } from "@/kit/test-utils";
import type { ActionResult } from "@/platform/action";

const actions = vi.hoisted(() => ({ requestCodeAction: vi.fn(), verifyCodeAction: vi.fn(), chooseRoleAction: vi.fn(), haveAccountAction: vi.fn() }));
vi.mock("./actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));

import { CodeStep, LoginFlow } from "./LoginFlow";

/** Отказы отправки SMS (identity: otp_undeliverable, otp_send_failed) — так их отдаёт requestCodeAction. */

const t = ru.app.login;
const otp = ru.identity.otp.errors;
const UNDELIVERABLE: ActionResult<never> = { ok: false, code: "VALIDATION", error: otp.undeliverable, fieldErrors: { phone: [otp.undeliverable] } };
const SEND_FAILED: ActionResult<never> = { ok: false, code: "UNAVAILABLE", error: otp.sendFailed };

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.resetAllMocks();
});

/** Нажать кнопку и дождаться ответа действия. */
async function press(container: HTMLElement, label: string) {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === label);
  if (!button) throw new Error(`нет кнопки «${label}»`);
  await act(async () => button.click());
}

/** Единственное видимое поле шага (у поля с маской имя несёт скрытое). */
const field = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input:not([type="hidden"])');

describe("шаг номера", () => {
  const phoneStep = () => mount(<LoginFlow step="phone" role="client" next={null} device="mobile" />);

  it("на номер не приходят SMS — текст под полем номера, один раз", async () => {
    actions.requestCodeAction.mockResolvedValue(UNDELIVERABLE);
    mounted = phoneStep();
    await press(mounted.container, t.phone.submit);

    const phone = field(mounted.container);
    expect(phone?.getAttribute("aria-invalid")).toBe("true");
    const described = (phone?.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain(otp.undeliverable);
    expect(count(mounted.container.textContent ?? "", otp.undeliverable)).toBe(1);
  });

  it("SMS не отправлена — общая ошибка формы, поле номера без ошибки", async () => {
    actions.requestCodeAction.mockResolvedValue(SEND_FAILED);
    mounted = phoneStep();
    await press(mounted.container, t.phone.submit);

    expect(mounted.container.textContent).toContain(otp.sendFailed);
    expect(field(mounted.container)?.getAttribute("aria-invalid")).not.toBe("true");
  });
});

describe("шаг кода: «Отправить ещё раз»", () => {
  it.each([
    ["на номер не приходят SMS", UNDELIVERABLE, otp.undeliverable],
    ["SMS не отправлена", SEND_FAILED, otp.sendFailed],
  ])("%s — текст на экране; прежний код можно ввести, повторить можно сразу", async (_name, refusal, message) => {
    actions.requestCodeAction.mockResolvedValue(refusal);
    const onResent = vi.fn();
    mounted = mount(
      <CodeStep next={null} device="mobile" sent={{ phone: "+7 700 000 66 01", shownCode: null, retryAt: 0, notice: "none" }} onResent={onResent} />,
    );
    await press(mounted.container, t.code.resend);

    expect(actions.requestCodeAction).toHaveBeenCalledWith({ phone: "+7 700 000 66 01" });
    expect(count(mounted.container.textContent ?? "", message)).toBe(1);
    expect(onResent).not.toHaveBeenCalled();
    expect(field(mounted.container)?.disabled).toBe(false);
    await press(mounted.container, t.code.resend);
    expect(actions.requestCodeAction).toHaveBeenCalledTimes(2);
  });
});
