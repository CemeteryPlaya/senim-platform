import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw new Error(`redirect:${href}`);
  },
}));

const { default: RegisterPage } = await import("./page");

describe("/register — прежний адрес «Я мастер»", () => {
  it("ведёт на анкету мастера", () => {
    expect(() => RegisterPage()).toThrow("redirect:/register/executor");
  });
});
