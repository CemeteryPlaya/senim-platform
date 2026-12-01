import { describe, expect, it } from "vitest";
import { notificationTarget } from "./notification-target";

describe("notificationTarget: куда ведёт уведомление (список и push)", () => {
  it.each([
    "/operator/kyc",
    "/operator/executors/p1",
    "/operator/settings?tab=1",
    "/measurer/sm1",
    "/deals/7",
    "/deals/7?tab=money#x",
    "/executor/offers",
  ])("ссылка модуля %s — адрес экрана как есть", (link) => {
    expect(notificationTarget(link)).toBe(link);
  });

  it.each(["https://evil.example/x", "//evil.example", "/\\evil.example", "javascript:alert(1)", ""])("чужое %j — главная", (link) => {
    expect(notificationTarget(link)).toBe("/");
  });
});
