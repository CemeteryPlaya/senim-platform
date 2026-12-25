// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount, submit, type Mounted } from "@/kit/test-utils";

const { create, finalize, report } = vi.hoisted(() => ({ create: vi.fn(), finalize: vi.fn(), report: vi.fn() }));
vi.mock("@/kit", async (original) => ({ ...(await original<typeof import("@/kit")>()), toast: vi.fn() }));
vi.mock("./actions", () => ({ progressReportAction: report }));
vi.mock("../../../_upload/actions", () => ({ createUploadAction: create, finalizeUploadAction: finalize, discardUploadAction: vi.fn() }));
vi.mock("@/features/upload/transfer", async (original) => ({ ...(await original<object>()), sendToTarget: vi.fn(async () => undefined) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import { ProgressForm } from "./ProgressForm";

const EMPTY = "Напишите, что сделано, или приложите фото";

let mounted: Mounted | null = null;
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
  create.mockResolvedValue({ ok: true, data: { target: {}, token: "1" } });
  finalize.mockResolvedValue({ ok: true, data: { id: "f1", url: "/f" } });
  report.mockResolvedValue({ ok: false, code: "VALIDATION", error: "Проверьте поля", fieldErrors: { text: [EMPTY] } });
  mounted = mount(<ProgressForm dealId="d1" dealHref="/deals/1" device="mobile" />);
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.resetAllMocks();
});

const container = () => (mounted as Mounted).container;
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));

it("пустой отчёт: ошибка у поля; приложили фото — её больше нет (фото достаточно)", async () => {
  submit(container().querySelector("form") as HTMLFormElement);
  await flush();
  expect(container().textContent).toContain(EMPTY);

  const input = container().querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "a.gif", { type: "image/gif" })] });
  act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await flush();
  expect(container().textContent).not.toContain(EMPTY);
  expect(container().querySelector("textarea")?.getAttribute("aria-invalid")).not.toBe("true");
});
