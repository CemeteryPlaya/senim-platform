// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, type Mounted } from "@/kit/test-utils";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
/** Ответ действия «Получить код» отдаёт тест: форма зовёт свой onSuccess. */
const sent = vi.hoisted(() => ({ onSuccess: null as null | ((data: unknown) => void) }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => ({ requestEmailCodeAction: vi.fn(), verifyEmailCodeAction: vi.fn() }));
vi.mock("../_shell/form", () => ({
  useActionForm: (_action: unknown, options?: { onSuccess?: (data: unknown) => void }) => {
    if (options?.onSuccess) sent.onSuccess = options.onSuccess;
    return { pending: false, error: null, fieldErrors: {}, onSubmit() {}, submit: async () => {} };
  },
}));

import { EmailFlow } from "./EmailFlow";

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.clearAllMocks();
});

describe("история браузера на экране почты", () => {
  it("шаг кода встаёт на место шага адреса: «Назад» после подтверждения не открывает экран почты", () => {
    mounted = mount(<EmailFlow step="address" next="/register/executor?step=name" back={{ href: "/register/executor?step=form", label: "Назад" }} device="mobile" />);
    act(() => sent.onSuccess?.({ email: "erlan@mail.kz", shownCode: "123456", alreadySent: false }));
    expect(router.replace).toHaveBeenCalledWith("/email?step=code&next=%2Fregister%2Fexecutor%3Fstep%3Dname");
    expect(router.push).not.toHaveBeenCalled();
  });
});
