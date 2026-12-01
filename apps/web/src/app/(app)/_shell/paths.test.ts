import { describe, expect, it } from "vitest";
import { ONBOARDING_SCREENS, safeLocalPath, to } from "./paths";

// После переключения (этап 6) адрес экрана — путь как есть: префикса /v2 нет, старые адреса переадресует next.config.ts.
describe("to: путь экрана как есть", () => {
  it.each([
    ["/", "/"],
    ["", "/"],
    ["/deals/42", "/deals/42"],
    ["deals", "/deals"],
    ["/?a=1", "/?a=1"],
    ["?a=1", "/?a=1"],
    ["/#x", "/#x"],
    ["/deals?tab=money#x", "/deals?tab=money#x"],
  ])("to(%j) → %j", (input, expected) => {
    expect(to(input)).toBe(expected);
  });
});

describe("экраны первых шагов — корневые адреса", () => {
  it("согласие, знакомство, почта, второй шаг входа оператора", () => {
    expect(ONBOARDING_SCREENS).toEqual(["/consent", "/welcome", "/email", "/operator/mfa"]);
  });
});

describe("safeLocalPath: только путь этого сайта", () => {
  it.each([
    "/",
    "/deals/1",
    "/deals/1?tab=money&f=a",
    "/example.com",
    "/requests/%D0%B0",
    "/%2F%2Fexample.com",
    "/%5Cexample.com",
    "/a//b",
  ])("%j — как есть", (path) => {
    expect(safeLocalPath(path)).toBe(path);
  });

  it.each([
    "//example.com",
    "///example.com",
    "/\\example.com",
    "/\\\\example.com",
    "\\example.com",
    "\\\\example.com",
    "/ //example.com",
    " //example.com",
    " /deals",
    "/\t/example.com",
    "/\n/example.com",
    "\t//example.com",
    "/deals\u0000",
    "/deals\u007f",
    "https://example.com",
    "javascript:alert(1)",
    "example.com",
    "",
  ])("%j → «/»", (path) => {
    expect(safeLocalPath(path)).toBe("/");
  });
});
