// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { masterCompany } from "@/i18n/ru/app/master-company";
import { mount, submit, type Mounted } from "@/kit/test-utils";

const { saveCompanyAction } = vi.hoisted(() => ({ saveCompanyAction: vi.fn() }));
vi.mock("./actions", () => ({ saveCompanyAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import { CompanyForm } from "./CompanyForm";

const t = masterCompany.company.form;
let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.clearAllMocks();
});

it("условия замера скрыты — сохранённые уходят прежними: форма их не стирает", async () => {
  saveCompanyAction.mockResolvedValue({ ok: true, data: { about: "Кухни на заказ", aboutMasked: false } });
  const initial = { about: "Кухни на заказ", years: "7", specializationIds: ["kitchen"], terms: "FEE_IF_NO_DEAL" as const, fee: "15 000", city: "Астана" };
  mounted = mount(<CompanyForm initial={initial} types={[{ id: "kitchen", name: "Кухня" }]} measurement={false} device="mobile" />);
  expect(mounted.container.textContent).not.toContain(t.measurement);
  submit(mounted.container.querySelector("form") as HTMLFormElement);
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve))));
  expect(saveCompanyAction).toHaveBeenCalledTimes(1);
  expect(saveCompanyAction.mock.calls[0]?.[0]).toMatchObject({ measurementTerms: "FEE_IF_NO_DEAL", measurementFee: 15_000 });
});
