import { describe, expect, it, vi } from "vitest";
import { html } from "@/kit/test-utils";
import type { DesktopUser } from "./DesktopShell";

const seen = vi.hoisted(() => ({ users: [] as unknown[] }));

// Что уходит в клиентский компонент, сериализуется в RSC-поток: подменяем меню и смотрим на его проп.
vi.mock("./AvatarMenu", () => ({
  AvatarMenu: ({ user }: { user: unknown }) => {
    seen.users.push(user);
    return null;
  },
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => null,
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("./session-actions", () => ({ logout: vi.fn() }));
vi.mock("./theme-actions", () => ({ chooseTheme: vi.fn(async () => undefined) }));

const { DesktopShell } = await import("./DesktopShell");
const { navFor } = await import("./nav");

const nav = navFor({ id: "u-1", role: "CLIENT", executor: null }, { preContractFlows: false, inspiration: false, materialsCalculator: false, submerchantRegistry: false, oneRole: false });

describe("DesktopShell: что уходит в меню аватара", () => {
  it("только ФИО и имя: id, телефон, роли, ИИН и согласия в клиентский компонент не попадают", () => {
    // Весь CurrentUser, как его отдаёт layout: лишние поля при передаче переменной тип пропускает.
    const whole = {
      fullName: "Айгерим Сапарова",
      displayName: "Айгерим",
      id: "u1",
      phone: "+77001234567",
      iinLast4: "1234",
      roles: ["CLIENT"],
      mfa: { required: false, verifiedAt: null },
      consents: [{ id: "c1" }],
    };
    const user: DesktopUser = whole;
    seen.users.length = 0;
    html(
      <DesktopShell nav={nav} user={user}>
        x
      </DesktopShell>,
    );
    expect(seen.users).toEqual([{ fullName: "Айгерим Сапарова", displayName: "Айгерим" }]);
  });
});
