import { describe, expect, it } from "vitest";
import { loginHref, nextForRole, preselectedRole } from "./steps";

describe("loginHref: куда человек попадёт после входа", () => {
  it("«Заказать мебель» — сразу к заявке, мастер — в свой дом", () => {
    expect(loginHref("client")).toBe(`/login?${new URLSearchParams({ role: "client", next: "/requests/new" })}`);
    expect(loginHref("executor")).toBe("/login?role=executor");
  });
});

describe("nextForRole: возврат после выбора роли", () => {
  it.each([
    ["client", "/requests/new", "/requests/new"],
    ["executor", "/requests/new", null],
    ["executor", "/requests/new?executor=7", null],
    ["executor", "/requests/newest", "/requests/newest"],
    ["executor", "/deals/42", "/deals/42"],
    ["executor", "/register/executor", "/register/executor"],
    ["executor", null, null],
  ] as const)("%s, %s → %s", (role, next, expected) => {
    expect(nextForRole(role, next)).toBe(expected);
  });
});

describe("preselectedRole: какая карточка выбрана при открытии", () => {
  it.each<[unknown, "CLIENT" | "EXECUTOR" | null, "client" | "executor"]>([
    [undefined, null, "client"],
    ["", null, "client"],
    ["operator", null, "client"],
    [undefined, "EXECUTOR", "executor"],
    [undefined, "CLIENT", "client"],
    ["executor", null, "executor"],
    ["executor", "CLIENT", "executor"],
    ["client", "EXECUTOR", "client"],
  ])("адрес %j, cookie %j → %s", (param, remembered, expected) => {
    expect(preselectedRole(param, remembered)).toBe(expected);
  });
});
