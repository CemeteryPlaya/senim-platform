// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deal } from "@/i18n/ru/app/deal";
import { masterCompany } from "@/i18n/ru/app/master-company";
import { masterPortfolio } from "@/i18n/ru/app/master-portfolio";
import { masterSteps } from "@/i18n/ru/app/master-steps";
import { measurer } from "@/i18n/ru/app/measurer";
import { files as filesTexts } from "@/i18n/ru/files";
import { mount, submit, type Mounted } from "@/kit/test-utils";
import { createUploadAction } from "./actions";

const actions = vi.hoisted(() => ({ openDisputeAction: vi.fn(), submitPositionAction: vi.fn(), progressReportAction: vi.fn(), createWorkAction: vi.fn(), updateWorkAction: vi.fn(), submitKycAction: vi.fn(), completeSiteMeasurementAction: vi.fn() }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/kit", async (original) => ({ ...(await original<typeof import("@/kit")>()), toast }));
vi.mock("../deals/[id]/dispute/actions", () => actions);
vi.mock("../deals/[id]/progress/actions", () => actions);
vi.mock("../executor/portfolio/actions", () => actions);
vi.mock("../executor/profile/kyc/actions", () => actions);
vi.mock("../measurer/[id]/actions", () => actions);
vi.mock("./actions", () => ({
  createUploadAction: vi.fn(async () => ({ ok: false, code: "VALIDATION", error: "Файл повреждён" })),
  finalizeUploadAction: vi.fn(),
  discardUploadAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import { DisputeForm } from "../deals/[id]/dispute/DisputeForm";
import { PositionForm } from "../deals/[id]/dispute/PositionForm";
import { ProgressForm } from "../deals/[id]/progress/ProgressForm";
import { WorkForm } from "../executor/portfolio/_parts/WorkForm";
import { EMPTY_VALUES } from "../executor/portfolio/_parts/work-view";
import { KycForm } from "../executor/profile/kyc/KycForm";
import { VisitForm } from "../measurer/[id]/_parts/VisitForm";

let mounted: Mounted | null = null;
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.clearAllMocks();
});

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));
const alerts = (container: HTMLElement) => [...container.querySelectorAll('[role="alert"]')].filter((node) => node.textContent === filesTexts.uploader.unfinished);

/** Имя, форма и её просьба подождать загрузку. */
const FORMS: [name: string, form: ReactElement, uploading: string][] = [
  ["спор", <DisputeForm key="f" dealId="d1" side="CLIENT" dealTitle="Кухня" backHref="/deals/1" device="mobile" />, deal.dispute.form.uploading],
  ["позиция по спору", <PositionForm key="f" disputeId="s1" side="EXECUTOR" />, deal.dispute.form.uploading],
  ["ход работ", <ProgressForm key="f" dealId="d1" dealHref="/deals/1" device="mobile" />, masterSteps.progress.photos.uploading],
  ["работа портфолио", <WorkForm key="f" device="mobile" types={[]} initial={{ ...EMPTY_VALUES, title: "Кухня" }} photos={[]} maxPhotos={10} />, masterPortfolio.form.uploading],
  ["документы KYC", <KycForm key="f" device="mobile" />, masterCompany.kyc.form.uploading],
  ["замер", <VisitForm key="f" siteMeasurementId="m1" device="mobile" />, measurer.visit.uploading],
];

/** Заполнить описание (где оно есть), выбрать фото и отправить форму. */
async function sendWithPhoto(form: ReactElement) {
  mounted = mount(form);
  const { container } = mounted;
  const field = container.querySelector("textarea");
  if (field) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, "Фасад поцарапан сбоку");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const input = container.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "a.gif", { type: "image/gif" })] });
  act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await flush();
  expect(alerts(container)).toHaveLength(0);

  submit(container.querySelector("form") as HTMLFormElement);
  await flush();
  return { container, field, input };
}

describe("форма с незагруженным фото не отправляется", () => {
  it.each(FORMS)("%s: фото ещё грузится — просьба подождать, введённое на месте", async (_name, form, uploading) => {
    vi.mocked(createUploadAction).mockImplementationOnce(() => new Promise(() => {}));
    const { container, field } = await sendWithPhoto(form);
    expect(toast.mock.calls).toEqual([[uploading]]);
    expect(alerts(container)).toHaveLength(0);
    if (field) expect(field.value).toBe("Фасад поцарапан сбоку");
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
  });

  it.each(FORMS)("%s: отказ у фото, фокус на разделе, введённое на месте", async (_name, form) => {
    const { container, field, input } = await sendWithPhoto(form);
    const [alert, ...rest] = alerts(container);
    expect(rest).toEqual([]);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(alert ?? null)).toBe(true);
    expect(document.activeElement?.contains(input)).toBe(true);
    if (field) expect(field.value).toBe("Фасад поцарапан сбоку");
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
  });
});
